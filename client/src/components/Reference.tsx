import type { Reference } from "@opsbot-desk/server/api";
import { itemAt, keyOf, nameOf } from "@opsbot-desk/server/references";
import { type ReactNode, useContext } from "react";
import { ReferencesContext, isEnded, standing } from "@/lib/references.ts";
import { cn } from "@/lib/utils.ts";

type Look = Pick<Reference, "type" | "state" | "checks">;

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

/** It is hidden from a screen reader, so the words beside it say the same. */
export function ReferenceIcon({ type, state, checks, className }: Look & { className?: string }) {
  const name = state === "unknown" ? state : `${type} ${state}`;
  const mark = checks && CHECKS[checks];
  return (
    <span
      aria-hidden="true"
      data-reference={name}
      data-checks={checks ?? undefined}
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
export function ReferenceLink({ href, children }: { href: string; children: ReactNode }) {
  const references = useContext(ReferencesContext);
  const item = itemAt(href);
  if (!item) {
    return null;
  }
  const known = references[keyOf(item)];
  const { type, state, checks, review, title, tag } = known ?? {
    ...item,
    state: "unknown" as const,
    checks: null,
    review: null,
    title: null,
    tag: null,
  };
  const name = nameOf({ ...item, type }, tag);
  const words = [type === "pr" ? "Pull request" : "Issue", ...standing({ state, checks, review })];
  return (
    <a
      href={href}
      target="_blank"
      rel="noopener noreferrer"
      title={[title ?? name, standing({ state, checks, review }).join(", ")].join("\n")}
      className={cn(!children && "mt-0 inline-flex max-w-full items-baseline gap-1 align-bottom")}
    >
      <ReferenceIcon
        type={type}
        state={state}
        checks={checks}
        className={children ? "mr-1 align-[-0.15em]" : "self-center"}
      />
      <span className="sr-only">{words.join(", ")}: </span>
      {children ?? <span className="min-w-0">{unbroken(name)}</span>}
    </a>
  );
}

/** The thin card of an item, under the first message that names it. Once it ended, a quiet line. */
export function ReferenceCard({
  reference: posted,
  said,
}: {
  reference: Reference;
  /** What the bot wrote of it. */
  said: { title: string; line?: string } | undefined;
}) {
  const references = useContext(ReferencesContext);
  const known = references[keyOf(posted)];
  const reference = known && known.rev > posted.rev ? known : posted;
  const { repo, number, type, state, checks, tag } = reference;
  const name = nameOf(reference, tag);
  const title = reference.title ?? said?.title;
  const ended = isEnded(reference);
  const line = [title && name, ...standing(reference), state === "unknown" && said?.line].filter(
    Boolean,
  );
  return (
    <a
      href={`https://github.com/${repo}/${type === "pr" ? "pull" : "issues"}/${number}`}
      target="_blank"
      rel="noopener noreferrer"
      aria-label={`${title ?? name}. ${line.join(", ")}`}
      className={cn(
        "min-h-tap group mt-2 grid grid-cols-[2rem_minmax(0,1fr)] items-center px-4 py-1.5",
        !ended && "border-line bg-page rounded-input hover:border-ink border",
      )}
    >
      <ReferenceIcon type={type} state={state} checks={checks} />
      <span className="text-hint min-w-0">
        <b
          className={cn("block truncate font-semibold", ended && "text-muted group-hover:text-ink")}
        >
          {title ?? name}
        </b>
        <span className="text-label text-muted block [overflow-wrap:anywhere]">
          {line.join(" · ")}
        </span>
      </span>
    </a>
  );
}
