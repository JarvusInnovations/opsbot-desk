import type { WorkState } from "../api.ts";

/*
 * How a worker stands, from what the bot's harness tells of it. The reports come from processes of
 * their own, so they can come twice, late or in another order than they happened. Each carries the time
 * it happened at, and what is older than what is known changes nothing.
 */

/**
 * What the harness saw. `started`: it runs, for the first time or again. `more`: it was sent more to do.
 * `paused`: it stopped while work it started itself goes on, and will go on by itself. `ended`: it
 * stopped with none. `reported`: it handed back its final report. `stopped`: it was stopped, or died.
 */
export const SEEN = ["started", "more", "paused", "ended", "reported", "stopped"] as const;
export type Seen = (typeof SEEN)[number];

/**
 * Who or what ended it. After a `stop` it can turn out to go on, as after `gone`, which is a guess: the
 * harness no longer had it, or nothing was heard of it. The others are certain.
 */
export type EndedBy = "stop" | "gone" | "report" | "stopped" | "bot";

export interface Standing {
  state: WorkState;
  /** Null while it is open, and for what ended before this was kept. */
  ended_by: EndedBy | null;
  /** When the last thing happened that said how it stands. */
  told_at: string;
  /** What it started itself and waits for, in words, and the harness's ids of it. */
  waits_on: string | null;
  waits: string | null;
  /** When it was last sent more to do. */
  more_at: string | null;
  outcome: string | null;
}

export interface Report {
  at: string;
  /** Without one it is a step, which only a worker that runs takes. */
  seen?: Seen | undefined;
  on?: string | undefined;
  waits?: string[] | undefined;
  why?: string | undefined;
}

const isOpen = ({ state }: Standing) => state === "running" || state === "waiting";
/** Whether a sign of life is enough to undo its end. */
const isUnsure = ({ ended_by: by }: Standing) => by === "stop" || by === "gone";

/** How it stands after a report. The same object when the report changes nothing. */
export function after(now: Standing, { at, seen, on, waits, why }: Report): Standing {
  const more_at = seen === "more" && (now.more_at === null || at > now.more_at) ? at : now.more_at;
  if (at <= now.told_at) return more_at === now.more_at ? now : { ...now, more_at };
  const open = isOpen(now);
  const as = (state: WorkState, ended_by: EndedBy | null, rest: Partial<Standing> = {}) => ({
    ...now,
    state,
    ended_by,
    told_at: at,
    waits_on: null,
    waits: null,
    more_at,
    outcome: null,
    ...rest,
  });
  switch (seen) {
    case "started":
    case "more":
      return as("running", null);
    case undefined:
      return open || isUnsure(now) ? as("running", null) : now;
    case "paused":
      return open || isUnsure(now)
        ? as("waiting", null, { waits_on: on ?? null, waits: JSON.stringify(waits ?? []) })
        : now;
    // A later end leaves a certain one as it is, and is what a late start is compared with.
    case "ended":
      return open || isUnsure(now) ? as("finished", "stop") : { ...now, told_at: at };
    case "reported":
      return open || isUnsure(now) ? as("finished", "report") : { ...now, told_at: at };
    case "stopped":
      return open || isUnsure(now)
        ? as("stopped", "stopped", { outcome: why ?? null })
        : { ...now, told_at: at };
  }
}

/** Whether a worker that is open is there no more, by what the harness says is still alive. */
export function isGone(
  now: Standing,
  ref: string,
  at: string,
  alive: ReadonlySet<string>,
): boolean {
  if (!isOpen(now) || at <= now.told_at || alive.has(ref)) return false;
  if (now.state === "running") return true;
  // One the bot itself said waits is waiting for something the harness does not know of.
  return now.waits !== null && !(JSON.parse(now.waits) as string[]).some((id) => alive.has(id));
}
