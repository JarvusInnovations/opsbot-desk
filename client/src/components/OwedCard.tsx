import type { LinkedWork, Owed } from "@opsbot-desk/server/api";
import { owedSince } from "@opsbot-desk/server/cards";
import { useContext } from "react";
import { Link } from "react-router";
import { useDesk, useDeskState } from "@/lib/desk-context.ts";
import { moment, until } from "@/lib/format.ts";
import { LeadContext } from "@/lib/lit.ts";
import { OwedContext, isStaleSince, lasting, nudgeLine } from "@/lib/owed.ts";
import type { Line } from "@/lib/stage.ts";
import { useInWords } from "@/lib/thread-links.ts";
import { cn } from "@/lib/utils.ts";
import { WorksContext, leadsToWorker, linkedLine } from "@/lib/work.ts";
import { LookClosely } from "./ApprovalCard.tsx";
import { CodeWords, Written } from "./Code.tsx";
import { Icon } from "./Icon.tsx";
import { StageLine } from "./StageLine.tsx";
import { StateIcon } from "./StateIcon.tsx";

/** The one thing the person can do with it. It is sent at once, since it changes nothing. */
function Nudge({ owed, now, line }: { owed: Owed; now: number; line: Line | null | undefined }) {
  const desk = useDesk();
  const inWords = useInWords();
  const pending = useDeskState().nudges[owed.id];
  const last = nudgeLine(owed.nudged, now);
  const isSending = pending?.state === "sending";
  const isOff = isSending || last?.canAgain === false;
  return (
    <>
      <div className="mt-2 flex flex-wrap items-center gap-x-3 gap-y-1">
        <button
          type="button"
          className="pill aria-disabled:hover:border-control aria-disabled:cursor-default aria-disabled:opacity-50"
          // Not `disabled`, which would take the focus from whoever just pressed it.
          aria-disabled={isOff}
          aria-label={`Nudge: ${inWords(owed.what)}`}
          onClick={() => {
            if (!isOff) {
              void desk.nudge(owed);
            }
          }}
        >
          Nudge
        </button>
        <span role="status" className="text-hint text-muted">
          {isSending ? "Sending" : last?.words}
        </span>
      </div>
      {line && <StageLine line={line} iconFirst className="mt-1" />}
      {pending?.state === "failed" && (
        <p role="alert" className="text-hint mt-1">
          {pending.problem}
        </p>
      )}
    </>
  );
}

/** A worker at it, in one line that leads to its card. */
function Worker({ worker, what, now }: { worker: LinkedWork; what: string; now: number }) {
  const lead = useContext(LeadContext);
  const known = useContext(WorksContext).get(worker.id);
  // The work's own card hears of each step, so it knows better whether it is quiet.
  const { state, words } = linkedLine(
    known && known.rev >= worker.rev ? { ...known, card: worker.card } : worker,
    now,
  );
  return (
    <li>
      <button
        type="button"
        aria-label={`${leadsToWorker(worker, what)}: ${worker.label}, ${words}`}
        title={`${worker.label}, ${words}`}
        className="hover:bg-soft rounded-input text-hint text-muted -mx-2 grid min-h-tap w-[calc(100%+1rem)] grid-cols-[1rem_minmax(0,1fr)] items-center gap-x-2 px-2 text-left"
        onClick={() => lead({ message: worker.message, card: { id: worker.card } })}
      >
        <StateIcon state={state} />
        {/* On a phone how it stands goes below the label, where there is room for what came of it. */}
        <span className="flex min-w-0 max-md:flex-col">
          <span className="text-ink decoration-control truncate underline underline-offset-[0.2em] md:max-w-[65%] md:shrink-0">
            <CodeWords text={worker.label} still />
          </span>
          <span className="min-w-0 truncate">
            <span className="whitespace-pre max-md:hidden"> · </span>
            <CodeWords text={words} still />
          </span>
        </span>
      </button>
    </li>
  );
}

function OpenOwed({ owed, now, line }: { owed: Owed; now: number; line: Line | null | undefined }) {
  const { bot, staleMs } = useContext(OwedContext);
  const { promised_at: promised, wakes_at: wakes, woke_at: woke } = owed;
  const since = owedSince(owed);
  const isStale = !wakes && isStaleSince(since, now, staleMs);
  const inWords = useInWords();
  return (
    <section
      aria-label={`${bot} owes: ${inWords(owed.what)}`}
      data-stale={isStale}
      className={cn(
        "border-line bg-page rounded-input mt-2 grid grid-cols-[1rem_minmax(0,1fr)] gap-x-3 border px-4 py-3",
        isStale && "border-control shadow-[inset_3px_0_var(--color-control)]",
      )}
    >
      <Icon name="owed" size={16} className={cn("mt-0.5", !isStale && "text-muted")} />
      <div className="min-w-0">
        <p className="section-label">{bot} owes</p>
        <p className="mt-1 font-semibold [overflow-wrap:anywhere]">
          <Written text={owed.what} />
        </p>
        <LookClosely text={owed.what} />
        <p className={cn("text-hint", isStale ? "font-semibold" : "text-muted")}>
          {isStale
            ? `Still open after ${lasting(now - Date.parse(since))}`
            : `${wakes || woke ? "Promised" : "Open since"} ${moment(promised, now)}`}
        </p>
        {(wakes ?? woke) && (
          <p className={cn("text-hint", wakes ? "font-semibold" : "text-muted")}>
            {wakes ? `Wakes ${until(wakes, now)}` : `Woke ${moment(since, now)}`}
          </p>
        )}
        {owed.waits_on && (
          <p className="text-hint text-muted [overflow-wrap:anywhere]">
            Waits on: <Written text={owed.waits_on} />
          </p>
        )}
        <LookClosely text={owed.waits_on ?? ""} />
        {owed.workers.length > 0 && (
          <ul aria-label="Workers" className="mt-1">
            {owed.workers.map((worker) => (
              <Worker key={worker.id} worker={worker} what={inWords(owed.what)} now={now} />
            ))}
          </ul>
        )}
        <Nudge owed={owed} now={now} line={line} />
      </div>
    </section>
  );
}

/** One that was settled: a line, with what came of it or why not. */
function SettledOwed({ owed, now }: { owed: Owed; now: number }) {
  const { what, state, ended_at: endedAt, outcome, reason, delivered, thread, message } = owed;
  const isDone = state === "done";
  const said = outcome ?? reason;
  const inWords = useInWords();
  return (
    <div className="text-hint text-muted mt-2 grid grid-cols-[1rem_minmax(0,1fr)] gap-x-3 px-4">
      <Icon
        name={isDone ? "check" : "close"}
        size={16}
        className={cn("mt-0.5", isDone && "text-done")}
      />
      <div className="min-w-0">
        <p className="[overflow-wrap:anywhere]">
          <b className={cn("font-semibold", isDone && "text-ink")}>
            <Written text={what} />
          </b>{" "}
          {isDone ? "done" : "dropped"}, {moment(endedAt ?? owed.promised_at, now)}
          {said && <Written text={`: ${said}`} />}
        </p>
        <LookClosely text={said ?? ""} />
        {delivered && delivered !== message && (
          <Link
            to={`/chat/${thread}?m=${delivered}`}
            aria-label={`Show the message that delivered it: ${inWords(what)}`}
            className="quiet -my-1 -ml-3"
          >
            Show the message
          </Link>
        )}
      </div>
    </div>
  );
}

/** What the bot said it would do. Only the bot settles it, and the person can nudge it. */
export function OwedCard({
  owed,
  now,
  line,
}: {
  owed: Owed;
  now: number;
  /** How far the last nudge has come. Nothing once the bot has said something about it. */
  line?: Line | null | undefined;
}) {
  return owed.state === "open" ? (
    <OpenOwed owed={owed} now={now} line={line} />
  ) : (
    <SettledOwed owed={owed} now={now} />
  );
}
