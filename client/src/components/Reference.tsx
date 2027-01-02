import type { Reference, ReferenceCheck } from "@opsbot-desk/server/api";
import { itemAt, keyOf, nameOf } from "@opsbot-desk/server/references";
import { type ReactNode, useContext, useRef } from "react";
import { ReferencesContext, checksShown, isEnded, standing } from "@/lib/references.ts";
import { useCoarsePointer } from "@/lib/pointer.ts";
import { cn } from "@/lib/utils.ts";
import { CodeWords } from "./Code.tsx";
import { Icon } from "./Icon.tsx";
import { MergeNamed } from "./MergePull.tsx";
import { useDetails } from "@/lib/details.tsx";

type Look = Pick<Reference, "type" | "state" | "checks"> & Partial<Pick<Reference, "conflicts">>;

const BRANCH = (
  <>
    <circle cx="5" cy="4.5" r="2" />
    <circle cx="5" cy="15.5" r="2" />
    <path d="M5 6.5v7" />
  </>
);
const TARGET = <circle cx="15" cy="15.5" r="2" />;
const RING = <circle cx="10" cy="10" r="7.3" />;

/** One shape for each state. The color only repeats what the shape says. */
const DRAWINGS = {
  // Two branches, one of them on its way to the other.
  "pr open": (
    <>
      {BRANCH}
      {TARGET}
      <path d="M15 13.5V8a3 3 0 0 0-3-3H9.5M11.7 2.6L9.3 5l2.4 2.4" />
    </>
  ),
  // The same, with the way not drawn yet.
  "pr draft": (
    <>
      {BRANCH}
      {TARGET}
      <path d="M15 4v.1M15 8.6v.1" strokeWidth="2.6" />
    </>
  ),
  // The branch has come back.
  "pr merged": (
    <>
      {BRANCH}
      <circle cx="15" cy="10.5" r="2" />
      <path d="M5 6.5c.4 2.7 3.5 4 8 4" />
    </>
  ),
  "pr closed": (
    <>
      {BRANCH}
      {TARGET}
      <path d="M15 13.500V10M12.7 2.700l4.6 4.600M17.3 2.700l-4.6 4.6" />
    </>
  ),
  "issue open": (
    <>
      {RING}
      <circle cx="10" cy="10" r="1.7" fill="currentColor" stroke="none" />
    </>
  ),
  "issue done": (
    <>
      {RING}
      <path d="M6.8 10.300l2.3 2.3 4.2-4.8" />
    </>
  ),
  "issue not_planned": (
    <>
      {RING}
      <path d="M6 14l8-8" />
    </>
  ),
  unknown: (
    <>
      <circle cx="10" cy="10" r="7.3" strokeDasharray="2.6 3.130" />
      <path d="M8.2 8.300a1.9 1.9 0 1 1 2.7 1.700c-.6.3-.9.7-.9 1.300M10 13.700v.1" />
    </>
  ),
};

const COLORS: Record<Reference["state"], string> = {
  unknown: "text-muted",
  open: "text-ref-open",
  draft: "text-muted",
  merged: "text-ref-ended",
  closed: "text-ref-closed",
  done: "text-ref-ended",
  not_planned: "text-muted",
};

/** A disc, a cross and a ring. */
const CHECKS = {
  passing: { color: "text-ref-open", shape: <circle cx="5" cy="5" r="3.5" fill="currentColor" /> },
  failing: { color: "text-ref-closed", shape: <path d="M2 2l6 6M8 2L2 8" strokeWidth="2.4" /> },
  pending: { color: "text-ref-pending", shape: <circle cx="5" cy="5" r="3" strokeWidth="2" /> },
};

/** A warning sign. It stands in the place of the checks, because nothing can be merged before it goes. */
const CONFLICTS = {
  color: "text-ref-closed",
  shape: <path d="M5 1.2L9 8.600H1zM5 4v1.700M5 7.100v.1" strokeWidth="1.2" />,
};

/** It is hidden from a screen reader, so the words beside it say the same. */
export function ReferenceIcon({
  type,
  state,
  checks,
  conflicts = false,
  className,
}: Look & { className?: string }) {
  const name = state === "unknown" ? state : `${type} ${state}`;
  const mark = conflicts ? CONFLICTS : checks && CHECKS[checks];
  return (
    <span
      aria-hidden="true"
      data-reference={name}
      data-checks={checks ?? undefined}
      data-conflicts={conflicts || undefined}
      className={cn("inline-flex shrink-0 items-end gap-px", className)}
    >
      <svg
        viewBox="0 0 20 20"
        fill="none"
        stroke="currentColor"
        strokeWidth="1.8"
        strokeLinecap="round"
        strokeLinejoin="round"
        className={cn("block size-4", COLORS[state])}
      >
        {DRAWINGS[name as keyof typeof DRAWINGS] ?? DRAWINGS.unknown}
      </svg>
      {mark && (
        <svg
          viewBox="0 0 10 10"
          fill="none"
          stroke="currentColor"
          strokeLinecap="round"
          className={cn("-mb-px block size-2", mark.color)}
        >
          {mark.shape}
        </svg>
      )}
    </span>
  );
}

/** What is not a name of its own must not break in two at its space. */
const unbroken = (name: string) => name.replaceAll(" ", "\u00A0");

/**
 * An address of a pull request or an issue in a message. It leads where it was written to lead.
 * `children` are the words of a link that has any; an address alone is shown by its short name.
 */
export function ReferenceLink({
  href,
  children,
  className,
}: {
  href: string;
  children: ReactNode;
  className?: string;
}) {
  const references = useContext(ReferencesContext);
  const item = itemAt(href);
  const known = item ? references[keyOf(item)] : undefined;
  const link = useRef<HTMLAnchorElement>(null);
  const { isOpen, hover, press, panel } = useDetails(known, link);
  if (!item) {
    return null;
  }
  const { type, state, checks, review, conflicts, title, tag } = known ?? {
    ...item,
    state: "unknown" as const,
    checks: null,
    review: null,
    conflicts: false,
    title: null,
    tag: null,
  };
  const name = nameOf({ ...item, type }, tag);
  const stands = standing({ state, checks, review, conflicts });
  const words = [type === "pr" ? "Pull request" : "Issue", ...stands];
  return (
    <>
      <a
        ref={link}
        href={href}
        target="_blank"
        rel="noopener noreferrer"
        // What is known has its details, and two boxes would lie over each other.
        title={known ? undefined : [title ?? name, stands.join(", ")].join("\n")}
        aria-expanded={known ? isOpen : undefined}
        className={cn(
          "[-webkit-touch-callout:none]",
          !children && "mt-0 inline-flex max-w-full items-baseline gap-1 align-bottom",
          className,
        )}
        {...hover}
        {...press}
        onPointerDown={(event) => {
          hover.onPointerDown?.(event);
          press.onPointerDown?.(event);
        }}
      >
        <ReferenceIcon
          type={type}
          state={state}
          checks={checks}
          conflicts={conflicts}
          className={children ? "mr-1 align-[-0.15em]" : "self-center"}
        />
        <span className="sr-only">{words.join(", ")}: </span>
        {children ?? <span className="min-w-0">{unbroken(name)}</span>}
      </a>
      {panel}
    </>
  );
}

/** The same shapes as for all checks together, with the rest of the states. */
const CHECK: Record<ReferenceCheck["state"], { color: string; shape: ReactNode }> = {
  failed: CHECKS.failing,
  passed: CHECKS.passing,
  // A ring with a gap, which goes round.
  running: {
    color: "text-ref-pending",
    shape: (
      <g className="motion-safe:animate-round origin-[5px_5px]">
        <circle cx="5" cy="5" r="3" strokeWidth="2" strokeDasharray="13 5.85" />
      </g>
    ),
  },
  queued: { color: "text-muted", shape: <circle cx="5" cy="5" r="3.2" strokeWidth="1.3" /> },
  cancelled: {
    color: "text-muted",
    shape: <path d="M2.7 7.3l4.6-4.6M5 1.5a3.5 3.5 0 1 0 .01 0" strokeWidth="1.3" />,
  },
  skipped: { color: "text-muted", shape: <path d="M2 5h6" strokeWidth="1.8" /> },
};

/**
 * One line for each check, and each leads to its own page. The lines are too close together for a
 * finger, so with `all` the whole list is one link to that address instead.
 */
export function CheckList({
  rows,
  more,
  all,
  withState = false,
}: ReturnType<typeof checksShown> & {
  all: string | null;
  /** Says in words how each stands, in a place of its own that has the room. */
  withState?: boolean;
}) {
  const list = (
    <ul
      aria-label="Checks"
      // In a sentence it would else look like a list of the message.
      className={cn("text-label text-muted", withState ? "list-none pl-0" : "pr-4 pb-2 pl-12")}
    >
      {rows.map(({ name, state, url }) => {
        const { color, shape } = CHECK[state];
        const line = (
          <>
            <svg
              aria-hidden="true"
              data-check={state}
              viewBox="0 0 10 10"
              fill="none"
              stroke="currentColor"
              strokeLinecap="round"
              className={cn("block size-2.5 shrink-0", color)}
            >
              {shape}
            </svg>
            <span aria-hidden="true" className="truncate">
              {name}
            </span>
            {withState && (
              <span aria-hidden="true" className="ml-auto shrink-0 pl-2">
                {state}
              </span>
            )}
            <span className="sr-only">{`${name}: ${state}`}</span>
          </>
        );
        const look = "relative flex min-w-0 items-center gap-1.5";
        return (
          // Two checks can have one name, and each has its own page.
          <li key={`${name} ${url}`} title={`${name}: ${state}`} className="mt-0">
            {url && !all ? (
              <a
                href={url}
                target="_blank"
                rel="noopener noreferrer"
                className={cn(look, "hover:text-ink")}
              >
                {line}
              </a>
            ) : (
              <span className={look}>{line}</span>
            )}
          </li>
        );
      })}
      {more > 0 && <li className="mt-0 pl-4">and {more} more</li>}
    </ul>
  );
  return all ? (
    <a
      href={all}
      target="_blank"
      rel="noopener noreferrer"
      className="min-h-tap rounded-input block"
    >
      {list}
    </a>
  ) : (
    list
  );
}

/** The thin card of an item, under the first message that names it. Once it ended, a quiet line. */
export function ReferenceCard({
  reference: posted,
  said,
  canMerge = false,
}: {
  reference: Reference;
  /** What the bot wrote of it. */
  said: { title: string; line?: string } | undefined;
  /** Under a message. On a step the step has the button. */
  canMerge?: boolean;
}) {
  const references = useContext(ReferencesContext);
  // What came with the message is in there too, so this is one copy for all cards of an item.
  const known = references[keyOf(posted)];
  const reference = known && known.rev >= posted.rev ? known : posted;
  const { repo, number, type, state, checks, conflicts, tag } = reference;
  const name = nameOf(reference, tag);
  const title = reference.title ?? said?.title;
  const ended = isEnded(reference);
  const line = [title && name, ...standing(reference), state === "unknown" && said?.line].filter(
    Boolean,
  );
  const shown = checksShown(reference);
  const isCoarse = useCoarsePointer();
  const card = useRef<HTMLDivElement>(null);
  const details = useDetails(reference, card);
  const address = `https://github.com/${repo}/${type === "pr" ? "pull" : "issues"}/${number}`;
  return (
    <div
      ref={card}
      className={cn("mt-2", !ended && "border-line bg-page rounded-input hover:border-ink border")}
      {...details.hover}
    >
      <div className="flex items-center">
        <a
          href={address}
          target="_blank"
          rel="noopener noreferrer"
          aria-label={`${title ?? name}. ${line.join(", ")}`}
          aria-expanded={details.isOpen}
          className="min-h-tap rounded-input group grid flex-1 grid-cols-[2rem_minmax(0,1fr)] items-center px-4 py-1.5 [-webkit-touch-callout:none]"
          {...details.press}
        >
          <ReferenceIcon type={type} state={state} checks={checks} conflicts={conflicts} />
          <span className="text-hint min-w-0">
            <b
              className={cn(
                "block truncate font-semibold",
                ended && "text-muted group-hover:text-ink",
              )}
            >
              <CodeWords text={title ?? name} still />
            </b>
            <span className="text-label text-muted block [overflow-wrap:anywhere]">
              <CodeWords text={line.join(" · ")} still />
            </span>
          </span>
        </a>
        {details.panel}
        {isCoarse && (
          <button
            type="button"
            aria-haspopup="dialog"
            aria-label={`More about ${name}`}
            className="icon-button text-muted"
            onClick={({ currentTarget }) => details.open(currentTarget)}
          >
            <Icon name="about" size={18} />
          </button>
        )}
      </div>
      {shown.rows.length > 0 && (
        <CheckList {...shown} all={isCoarse ? `${address}/checks` : null} />
      )}
      {canMerge && reference.merge && <MergeNamed pull={reference} />}
    </div>
  );
}
