import type { Archived, ThreadSummary } from "@opsbot-desk/server/api";
import { type Ref, useEffect, useId, useLayoutEffect, useRef, useState } from "react";
import { archivedWords, openWords } from "@/lib/archive.ts";
import type { PendingArchive } from "@/lib/desk.ts";
import { useDesk } from "@/lib/desk-context.ts";
import { cn } from "@/lib/utils.ts";
import { LookClosely, RunOut } from "./ApprovalCard.tsx";
import { CodeWords } from "./Code.tsx";
import { Icon } from "./Icon.tsx";

/* Taking a chat out of the list and back: its menu, the question before, the time to undo, the mark. */

/** What is left of the room under a control for its menu. */
const MENU_HEIGHT = 72;

/** Asked once, before a chat is archived in which something is still open. */
export function ArchiveAnyway({
  title,
  words,
  onArchive,
  onClose,
}: {
  title: string;
  words: string;
  onArchive: () => void;
  onClose: () => void;
}) {
  const dialog = useRef<HTMLDialogElement>(null);
  const keep = useRef<HTMLButtonElement>(null);
  const id = useId();
  useEffect(() => {
    dialog.current?.showModal();
    keep.current?.focus();
  }, []);
  return (
    <dialog
      ref={dialog}
      role="alertdialog"
      aria-labelledby={`${id}-title`}
      aria-describedby={`${id}-words`}
      onClose={onClose}
      onClick={(event) => event.target === dialog.current && dialog.current.close()}
      // The page's own keys do nothing behind this.
      onKeyDown={(event) => event.stopPropagation()}
      className="border-line bg-card text-ink backdrop:bg-veil motion-safe:animate-sheet md:rounded-card fixed m-0 w-full max-w-none rounded-t-card border p-0 max-md:top-auto max-md:bottom-0 md:m-auto md:w-108"
    >
      <div className="grid gap-3 px-4 pt-4 pb-[calc(1rem+env(safe-area-inset-bottom))]">
        <h2 id={`${id}-title`} className="line-clamp-2 font-extrabold [overflow-wrap:anywhere]">
          Archive “<CodeWords text={title} still />”
        </h2>
        <div id={`${id}-words`}>
          <p>{words}</p>
          <p className="text-hint text-muted mt-1">
            What is open stays open, and you still find it on top of the thread list.
          </p>
        </div>
        <div className="flex flex-wrap gap-2">
          <button
            type="button"
            className="pill border-ink"
            onClick={() => {
              // First, so that the focus is back where it was before that place is gone.
              dialog.current?.close();
              onArchive();
            }}
          >
            Archive anyway
          </button>
          <button type="button" ref={keep} className="pill" onClick={() => dialog.current?.close()}>
            Keep it in the list
          </button>
        </div>
      </div>
    </dialog>
  );
}

/** The menu of a chat, on its row and in its header. */
export function ThreadMenu({
  ref,
  thread,
  from,
  bot,
  now,
  className,
  onProblem,
}: {
  ref?: Ref<HTMLButtonElement>;
  thread: ThreadSummary;
  from: PendingArchive["from"];
  bot: string;
  now: number;
  className?: string;
  /** With why a chat could not be moved back, or null when it was. */
  onProblem?: (problem: string | null) => void;
}) {
  const desk = useDesk();
  const id = useId();
  const menu = useRef<HTMLDivElement>(null);
  const [asked, setAsked] = useState<string | null>(null);
  const { title, archived } = thread;

  const choose = async () => {
    menu.current?.hidePopover();
    if (archived) {
      onProblem?.(await desk.unarchive(thread.id));
      return;
    }
    const words = openWords(thread, bot, now);
    if (words) {
      setAsked(words);
    } else {
      desk.archive(thread.id, from);
    }
  };
  return (
    <>
      <button
        type="button"
        ref={ref}
        popoverTarget={id}
        aria-haspopup="menu"
        aria-label={from === "row" ? `More for ${title}` : "More for this thread"}
        title="More"
        className={cn("icon-button text-muted hover:text-ink", className)}
        onKeyDown={(event) => {
          if (event.key === "ArrowDown") {
            event.preventDefault();
            menu.current?.showPopover({ source: event.currentTarget });
          }
        }}
      >
        <Icon name="more" size={22} />
      </button>
      <div
        ref={menu}
        id={id}
        popover="auto"
        role="menu"
        aria-label={`More for ${title}`}
        className="border-control bg-card text-ink rounded-input fixed inset-auto m-0 border p-1"
        onBeforeToggle={({ newState }) => {
          const box = menu.current;
          const control = box?.previousElementSibling?.getBoundingClientRect();
          if (newState === "open" && box && control) {
            const isBelow = control.bottom + MENU_HEIGHT < window.innerHeight;
            box.style.right = `${Math.max(8, document.documentElement.clientWidth - control.right)}px`;
            box.style.top = isBelow ? `${control.bottom}px` : "auto";
            box.style.bottom = isBelow ? "auto" : `${window.innerHeight - control.top}px`;
          }
        }}
        onToggle={({ newState }) => {
          if (newState === "open") {
            menu.current?.querySelector("button")?.focus({ preventScroll: true });
          }
        }}
        onKeyDown={(event) => {
          if (event.key === "Escape" || event.key === "Tab") {
            // The page would leave the chat.
            event.stopPropagation();
            event.preventDefault();
            menu.current?.hidePopover();
          }
        }}
      >
        <button
          type="button"
          role="menuitem"
          tabIndex={-1}
          className="min-h-tap hover:bg-soft rounded-tight text-hint flex w-full items-center gap-3 px-3 pr-5 font-semibold -outline-offset-3"
          onClick={() => void choose()}
        >
          <Icon name={archived ? "back" : "archive"} />
          {archived ? "Move back to the list" : "Archive"}
        </button>
      </div>
      {asked && (
        <ArchiveAnyway
          title={title}
          words={asked}
          onArchive={() => desk.archive(thread.id, from)}
          onClose={() => setAsked(null)}
        />
      )}
    </>
  );
}

/** In the place of a chat that was just archived, or of the control on its card, for as long as that can be taken back. */
export function Leaving({
  thread: { id, title },
  pending,
  at,
}: {
  thread: Pick<ThreadSummary, "id" | "title">;
  pending: PendingArchive;
  /** Which of its places this is. */
  at: PendingArchive["from"];
}) {
  const desk = useDesk();
  const undo = useRef<HTMLButtonElement>(null);
  const isHere = pending.from === at;
  const isHeld = pending.state === "held";
  // The control just pressed is gone, and this is what may be wanted next.
  useLayoutEffect(() => {
    if (isHere) {
      undo.current?.focus({ preventScroll: true });
    }
  }, [isHere]);
  return (
    <div className="grid w-full grid-cols-[minmax(0,1fr)_auto] items-center gap-x-3 py-2">
      <div className="text-hint min-w-0">
        {at === "row" && (
          <p className="text-body truncate font-semibold">
            <CodeWords text={title} still />
          </p>
        )}
        {/* Said once, where it was asked for. */}
        <p role={isHere ? "status" : undefined} className="text-muted">
          {isHeld ? "Going to the archive. Not sent yet." : "Going to the archive. Sending."}
        </p>
      </div>
      {isHeld && (
        <button
          type="button"
          ref={undo}
          aria-label={`Undo: archive ${title}`}
          className="pill"
          onClick={() => desk.undoArchive(id)}
        >
          Undo
        </button>
      )}
      {isHeld && <RunOut />}
    </div>
  );
}

/** Says why a chat is still where it was. */
export const NotMoved = ({ problem }: { problem: string | null | undefined }) =>
  problem && (
    <p role="alert" className="text-hint w-full pb-2 [overflow-wrap:anywhere]">
      <b>Nothing was moved.</b> {problem}
    </p>
  );

/** That a chat is archived, in one word. */
export const ArchivedMark = () => (
  <span className="border-control text-label text-muted inline-flex shrink-0 items-center gap-1 rounded-full border px-2 leading-normal font-semibold">
    <Icon name="archive" size={14} />
    Archived
  </span>
);

/** In the header of an archived chat: since when, by whom and why, and the way back. */
export function ArchivedLine({
  archived,
  bot,
  now,
  onBack,
}: {
  archived: Archived;
  bot: string;
  now: number;
  onBack: () => void;
}) {
  return (
    <div className="grid w-full grid-cols-[minmax(0,1fr)_auto] items-center gap-x-3">
      <div className="text-hint text-muted min-w-0 [overflow-wrap:anywhere]">
        <span className="flex flex-wrap items-center gap-x-2">
          <ArchivedMark />
          {/* The mark has said the first word. */}
          {archivedWords(archived, bot, now).replace("Archived ", "")}
        </span>
        {archived.reason && (
          <>
            <span className="text-ink block">
              <CodeWords text={archived.reason} />
            </span>
            <LookClosely text={archived.reason} />
          </>
        )}
      </div>
      <button type="button" className="pill" onClick={onBack}>
        Move back
      </button>
    </div>
  );
}
