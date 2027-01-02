import type { Reference, ReferenceDetail } from "@opsbot-desk/server/api";
import { nameOf } from "@opsbot-desk/server/references";
import { type FocusEvent, type RefObject, useEffect, useId, useLayoutEffect, useRef } from "react";
import { useDesk, useDeskState, useNow } from "@/lib/desk-context.ts";
import { count, when } from "@/lib/format.ts";
import { standing } from "@/lib/references.ts";
import { cn } from "@/lib/utils.ts";
import { LookClosely } from "./ApprovalCard.tsx";
import { CodeWords } from "./Code.tsx";
import { Icon } from "./Icon.tsx";
import { DescriptionText } from "./Markdown.tsx";
import { CheckList, ReferenceIcon } from "./Reference.tsx";

/*
 * More of a pull request or an issue, over the page: beside what the mouse or the keyboard is at, and
 * from the bottom for a finger. It is there to be read. Nothing in it changes anything.
 */

const GAP = 6;
/** What is enough room under a mention, and the most it takes. */
const ENOUGH = 320;
const HIGHEST = 480;

/** Beside a mention, or from the bottom of the page. */
export type DetailsAs = "beside" | "sheet";

const addressOf = ({ repo, number, type }: Reference) =>
  `https://github.com/${repo}/${type === "pr" ? "pull" : "issues"}/${number}`;

function Facts({
  detail,
  opened,
  now,
}: {
  detail: ReferenceDetail;
  opened: string | null;
  now: number;
}) {
  const { author, from, into, updated_at: updated, labels, changes } = detail;
  return (
    <>
      <p className="text-label text-muted mt-1 [overflow-wrap:anywhere]">
        {[
          author && `By ${author}`,
          opened && `opened ${when(opened, now)}`,
          updated && `updated ${when(updated, now)}`,
        ]
          .filter(Boolean)
          .join(", ")}
      </p>
      {from && into && (
        <p className="text-label mt-1 [overflow-wrap:anywhere]">
          <code>{from}</code> into <code>{into}</code>
        </p>
      )}
      {changes && (
        <p className="text-label text-muted mt-1">
          {count(changes.files, "file")} changed, <span className="sr-only">lines added: </span>
          <span className="text-ref-open">+{changes.added}</span>{" "}
          <span className="sr-only">and removed: </span>
          <span className="text-ref-closed">−{changes.removed}</span>
        </p>
      )}
      {labels.length > 0 && (
        <ul aria-label="Labels" className="mt-2 flex list-none flex-wrap gap-1 pl-0">
          {labels.map((label) => (
            <li
              key={label}
              className="border-line text-label text-muted mt-0 rounded-full border px-2 [overflow-wrap:anywhere]"
            >
              {label}
            </li>
          ))}
        </ul>
      )}
    </>
  );
}

/** What is said of an item. It asks for the details when it opens, and again when the item changes. */
function About({ reference, titleId }: { reference: Reference; titleId: string }) {
  const desk = useDesk();
  const now = useNow();
  const { id, rev, title, tag, type, state, checks, conflicts } = reference;
  const details = useDeskState().details[id];
  // A newer `rev` says that something of it changed.
  // oxlint-disable-next-line react/exhaustive-effect-dependencies
  useEffect(() => void desk.loadDetails(id), [desk, id, rev]);
  const { detail, problem } = details ?? { detail: null, problem: null };
  const isLoading = !details || details.isLoading;
  const name = nameOf(reference, tag);
  const { check_list: list, check_count: all, opened_at: opened } = reference;
  const kind = type === "pr" ? "Pull request" : "Issue";
  return (
    <>
      <div className="text-label text-muted flex items-center gap-2">
        <ReferenceIcon type={type} state={state} checks={checks} conflicts={conflicts} />
        <p className="min-w-0 [overflow-wrap:anywhere]">
          <span className="sr-only">{kind} </span>
          {[name, ...standing(reference)].join(" · ")}
        </p>
      </div>
      <p id={titleId} className="text-hint mt-1 font-semibold [overflow-wrap:anywhere]">
        <CodeWords text={title ?? name} still />
      </p>
      <LookClosely text={title ?? ""} />
      {detail && <Facts detail={detail} opened={opened} now={now} />}
      {list.length > 0 && (
        <div className="mt-3">
          <p className="section-label mb-1">Checks</p>
          <CheckList rows={list} more={Math.max(0, all - list.length)} all={null} withState />
        </div>
      )}
      {detail && (
        <div className="border-line text-hint mt-3 border-t pt-3">
          {detail.body.trim() ? (
            <>
              <DescriptionText
                key={detail.body}
                text={detail.body}
                more="More of the description"
              />
              {detail.is_cut && <p className="text-muted mt-2">The rest of it is at GitHub.</p>}
            </>
          ) : (
            <p className="text-muted">It has no description.</p>
          )}
        </div>
      )}
      <p role="status" className={cn("text-label text-muted mt-2", !isLoading && "sr-only")}>
        {isLoading ? "Reading the details" : problem ? "" : `The details of ${name} are shown`}
      </p>
      {problem && (
        <p role="alert" className="text-label mt-2 [overflow-wrap:anywhere]">
          {detail ? "This may be out of date." : "The details could not be read."} {problem}
        </p>
      )}
      <a
        href={addressOf(reference)}
        target="_blank"
        rel="noopener noreferrer"
        className="quiet -mb-2 -ml-3 no-underline"
      >
        Open at GitHub
        <Icon name="out" size={14} />
      </a>
    </>
  );
}

/** Puts it under what it is about, or over it where there is more room. */
function putBeside(box: HTMLElement, at: DOMRect) {
  const below = window.innerHeight - at.bottom - 2 * GAP;
  const above = at.top - 2 * GAP;
  const isBelow = below >= ENOUGH || below >= above;
  const right = document.documentElement.clientWidth - box.offsetWidth - 8;
  box.style.left = `${Math.max(8, Math.min(at.left, right))}px`;
  box.style.top = isBelow ? `${at.bottom + GAP}px` : "auto";
  box.style.bottom = isBelow ? "auto" : `${window.innerHeight - at.top + GAP}px`;
  box.style.maxHeight = `${Math.min(HIGHEST, isBelow ? below : above)}px`;
}

interface PanelProps {
  reference: Reference;
  as: DetailsAs;
  /** What it stands beside. */
  anchor: RefObject<HTMLElement | null>;
  box: RefObject<HTMLDivElement | null>;
  onClose: () => void;
  onStay: () => void;
  onAway: () => void;
  onLeft: (event: FocusEvent) => void;
}

export function DetailsPanel({
  reference,
  as,
  anchor,
  box,
  onClose,
  onStay,
  onAway,
  onLeft,
}: PanelProps) {
  const titleId = useId();
  const close = useRef(onClose);
  useEffect(() => {
    close.current = onClose;
  });
  useLayoutEffect(() => {
    const it = box.current;
    it?.showPopover();
    if (as === "sheet") {
      // What the finger held may have begun to select.
      getSelection()?.removeAllRanges();
      it?.focus({ preventScroll: true });
    } else if (it && anchor.current) {
      putBeside(it, anchor.current.getBoundingClientRect());
    }
  }, [as, anchor, box]);
  useEffect(() => {
    const onKey = (event: KeyboardEvent) => {
      if (event.key === "Escape") {
        // Before anything around it hears of the key, which would leave the view.
        event.stopPropagation();
        event.preventDefault();
        close.current();
      }
    };
    // It stands where the mention was.
    const onMove = ({ target }: Event) => {
      if (as === "beside" && !(target instanceof Node && box.current?.contains(target))) {
        close.current();
      }
    };
    window.addEventListener("keydown", onKey, true);
    window.addEventListener("scroll", onMove, true);
    window.addEventListener("resize", onMove);
    return () => {
      window.removeEventListener("keydown", onKey, true);
      window.removeEventListener("scroll", onMove, true);
      window.removeEventListener("resize", onMove);
    };
  }, [as, box]);
  const about = <About reference={reference} titleId={titleId} />;
  const look = "border-control bg-card text-ink text-left font-normal whitespace-normal not-italic";
  return as === "sheet" ? (
    <div
      ref={box}
      popover="manual"
      role="dialog"
      aria-labelledby={titleId}
      tabIndex={-1}
      className="bg-veil fixed inset-0 m-0! h-full max-h-none w-full max-w-none flex-col justify-end border-0 p-0 outline-none open:flex"
      // A tap beside it closes it, and does nothing else.
      onClick={(event) => event.target === event.currentTarget && onClose()}
    >
      <div
        className={cn(
          look,
          "rounded-t-card motion-safe:animate-sheet relative max-h-[80dvh] overflow-y-auto overscroll-contain border-t px-4 pt-4 pb-[calc(1rem+env(safe-area-inset-bottom))]",
        )}
      >
        <button
          type="button"
          className="icon-button float-right -mt-3 -mr-3"
          aria-label="Close"
          onClick={onClose}
        >
          <Icon name="close" />
        </button>
        {about}
      </div>
    </div>
  ) : (
    <div
      ref={box}
      popover="manual"
      role="dialog"
      aria-labelledby={titleId}
      tabIndex={-1}
      className={cn(
        look,
        "rounded-input fixed inset-auto m-0! w-[min(27rem,calc(100vw-1rem))] overflow-y-auto overscroll-contain border px-4 py-3 shadow-lg outline-none",
      )}
      onPointerEnter={onStay}
      onPointerLeave={onAway}
      onBlur={onLeft}
    >
      {about}
    </div>
  );
}
