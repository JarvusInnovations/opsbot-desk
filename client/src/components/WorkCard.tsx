import type { Work } from "@opsbot-desk/server/api";
import { placeOn } from "@opsbot-desk/server/cards";
import { useContext } from "react";
import { webAddress } from "@/lib/address.ts";
import { moment } from "@/lib/format.ts";
import { useNow } from "@/lib/desk-context.ts";
import { LeadContext } from "@/lib/lit.ts";
import { OwedContext } from "@/lib/owed.ts";
import { useInWords } from "@/lib/thread-links.ts";
import { cn } from "@/lib/utils.ts";
import { ago, workLine } from "@/lib/work.ts";
import { CardPlace } from "./CardPlace.tsx";
import { CodeWords, WrittenStill } from "./Code.tsx";
import { ReferenceCard } from "./Reference.tsx";
import { StateIcon } from "./StateIcon.tsx";

/** Where the work can be looked at, by its address: what it is was not checked by anyone. */
function WorkLink({ link }: { link: string }) {
  const address = webAddress(link);
  return (
    address && (
      <a
        href={address.href}
        target="_blank"
        rel="noreferrer"
        // The padding is for the finger, and takes no room in the line.
        className="text-ink decoration-control hover:decoration-ink -my-3 inline-block max-w-full truncate py-3 align-bottom font-semibold underline underline-offset-[0.2em]"
      >
        {address.host + address.pathname.replace(/\/$/u, "")}
      </a>
    )
  );
}

/** What the bot owes that the work is for. Each leads to its card. */
function For({ work }: { work: Work }) {
  const lead = useContext(LeadContext);
  const { bot } = useContext(OwedContext);
  const inWords = useInWords();
  return work.for.map(({ id, message, card, what }) => (
    <button
      key={id}
      type="button"
      aria-label={`For: ${inWords(what)}. Open what ${bot} owes`}
      title={inWords(what)}
      // As high as a finger needs, without that room between the lines.
      className="text-hint text-muted group -my-2 flex min-h-tap w-full items-center text-left"
      onClick={() => lead({ message, card: { id: card } })}
    >
      <span className="min-w-0 truncate">
        For:{" "}
        <span className="decoration-control group-hover:text-ink underline underline-offset-[0.2em]">
          <WrittenStill text={what} />
        </span>
      </span>
    </button>
  ));
}

/** Work that goes on. Its height stays the same while the steps go by. */
function OpenWork({ work }: { work: Work }) {
  const now = useNow(5000);
  const line = workLine(work, now);
  const quiet = line.state === "quiet";
  // What it waits on takes the place of the last step, so the card stays as high.
  const last = work.waits_on ?? work.step;
  return (
    <div
      className={cn(
        "border-line bg-page rounded-input mt-2 grid grid-cols-[1rem_minmax(0,1fr)] gap-x-3 border px-4 py-2.5",
        quiet && "border-dashed",
      )}
    >
      <span className={cn("mt-1", quiet && "text-muted")}>
        <StateIcon state={line.state} />
      </span>
      <div className="min-w-0">
        <p className="flex items-start justify-between gap-3">
          <b
            className={cn("min-w-0 font-semibold [overflow-wrap:anywhere]", quiet && "text-muted")}
          >
            <CodeWords text={work.label} />
          </b>
          {work.kind && (
            <span className="border-line text-label text-muted mt-0.5 shrink-0 rounded-full border px-2">
              {work.kind}
            </span>
          )}
        </p>
        <p className="text-hint text-muted">{line.words}</p>
        {last && (
          <p className="text-hint text-muted flex" title={last}>
            <span className="min-w-0 truncate">
              {work.waits_on ? "on its own work" : "last"}: <CodeWords text={last} still />
            </span>
            <span className="shrink-0 whitespace-pre"> · {ago(work.last_at, now)}</span>
          </p>
        )}
        {work.more_at && (
          <p className="text-hint text-muted">given more work {moment(work.more_at, now)}</p>
        )}
        {work.link && (
          <p className="text-hint mt-1">
            <WorkLink link={work.link} />
          </p>
        )}
        <For work={work} />
      </div>
    </div>
  );
}

/** Work that has ended: one line, and what came of it. */
function EndedWork({ work }: { work: Work }) {
  const line = workLine(work, 0);
  return (
    <div className="text-hint text-muted mt-2 grid grid-cols-[1rem_minmax(0,1fr)] gap-x-3 px-4">
      <span className="mt-0.5">
        <StateIcon state={line.state} />
      </span>
      <div className="min-w-0">
        <p className="[overflow-wrap:anywhere]">
          <b className="text-ink font-semibold">
            <CodeWords text={work.label} />
          </b>{" "}
          {line.words}
          {work.outcome && <CodeWords text={`: ${work.outcome}`} />}
          {work.link && " "}
          {work.link && <WorkLink link={work.link} />}
        </p>
        <For work={work} />
      </div>
    </div>
  );
}

/** A worker the bot started, as the bot's harness reports it. The bot wrote only its label. */
export function WorkCard({ work }: { work: Work }) {
  return (
    <>
      {work.ended_at ? <EndedWork work={work} /> : <OpenWork work={work} />}
      {/* What it opened or named, as a message that names it shows it. */}
      {work.references.map((reference) => (
        <CardPlace key={reference.id} id={placeOn(work, reference)}>
          <ReferenceCard reference={reference} said={undefined} />
        </CardPlace>
      ))}
    </>
  );
}
