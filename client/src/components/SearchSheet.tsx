import type { PadHit, SearchHit } from "@opsbot-desk/server/api";
import { useEffect, useRef, useState } from "react";
import { Link } from "react-router";
import { api } from "@/lib/api.ts";
import { padPath, shortDay, todayIn } from "@/lib/days.ts";
import { useDeskState } from "@/lib/desk-context.ts";
import { age } from "@/lib/format.ts";
import { withoutMarks } from "@/lib/outline.ts";
import { RETURNS } from "@/lib/needs.ts";
import { ArchivedMark } from "./Archive.tsx";
import { CodeWords } from "./Code.tsx";
import { Icon } from "./Icon.tsx";

type Found = { q: string; withArchived: boolean; hits: (SearchHit | PadHit)[] | null };

/** A line of a pad. It says which day it is from, and leads there. */
export function PadRow({ hit, today }: { hit: PadHit; today: string }) {
  const what = (
    <>
      <span className="min-w-0">
        <span className="flex items-center gap-2">
          <Icon name="day" size={18} className="text-muted" />
          <span className="truncate font-semibold">{hit.title ?? shortDay(hit.day, today)}</span>
          <span className="border-line text-label text-muted shrink-0 rounded-full border px-2 font-semibold">
            Pad
          </span>
        </span>
        {hit.line !== null && (
          <span className="text-hint text-muted line-clamp-2 [overflow-wrap:anywhere]">
            {withoutMarks(hit.text).text}
          </span>
        )}
      </span>
      {hit.title && <span className="text-hint text-muted">{shortDay(hit.day, today)}</span>}
    </>
  );
  return (
    <li className="border-line border-b">
      <Link
        to={padPath(hit, today, hit.line)}
        state={RETURNS}
        className="row grid-cols-[minmax(0,1fr)_auto]"
      >
        {what}
      </Link>
    </li>
  );
}

/** Search over every message, and every pad where there are any. The words are in the address, so back closes and reload keeps it. */
export function SearchSheet({
  q,
  withArchived,
  bot,
  now,
  onType,
  onFilter,
  onClose,
}: {
  q: string;
  /** Whether archived chats are searched as well. */
  withArchived: boolean;
  bot: string;
  now: number;
  onType: (q: string) => void;
  onFilter: (withArchived: boolean) => void;
  onClose: () => void;
}) {
  const dialog = useRef<HTMLDialogElement>(null);
  const [found, setFound] = useState<Found | null>(null);
  const pads = useDeskState().me?.pads;
  const what = pads?.on ? "messages and pads" : "messages";
  const today = todayIn(pads?.time_zone ?? "UTC", now);

  useEffect(() => {
    dialog.current?.showModal();
  }, []);
  useEffect(() => {
    if (!q.trim()) {
      return;
    }
    let current = true;
    const timer = setTimeout(() => {
      api.search(q, withArchived).then(
        ({ hits }) => current && setFound({ q, withArchived, hits }),
        () => current && setFound({ q, withArchived, hits: null }),
      );
    }, 150);
    return () => {
      current = false;
      clearTimeout(timer);
    };
  }, [q, withArchived]);

  const shown = q.trim() ? found : null;
  return (
    <dialog
      ref={dialog}
      aria-label="Search"
      onClose={onClose}
      onClick={(event) => event.target === dialog.current && dialog.current.close()}
      className="border-line bg-card text-ink backdrop:bg-veil motion-safe:animate-sheet md:rounded-card fixed m-0 h-[min(86dvh,46rem)] max-h-none w-full max-w-none flex-col overflow-hidden rounded-t-card border p-0 open:flex max-md:top-auto max-md:bottom-0 md:top-4 md:left-6 md:h-[min(38rem,76vh)] md:w-108"
    >
      <div className="flex items-center gap-2 px-4 pt-4 pb-2">
        <label className="border-control rounded-input bg-page focus-within:outline-ink flex min-h-12 flex-1 items-center gap-2 border px-3 focus-within:outline-3 focus-within:outline-offset-1">
          <Icon name="find" />
          <span className="sr-only">Search {what}</span>
          <input
            type="search"
            value={q}
            placeholder={`Search ${what}`}
            autoComplete="off"
            enterKeyHint="search"
            className="placeholder:text-muted min-w-0 flex-1 bg-transparent outline-none placeholder:opacity-100 [&::-webkit-search-cancel-button]:hidden"
            onChange={(event) => onType(event.target.value)}
          />
        </label>
        <button
          type="button"
          className="icon-button"
          aria-label="Close search"
          onClick={() => dialog.current?.close()}
        >
          <Icon name="close" />
        </button>
      </div>
      <div className="px-4">
        <button
          type="button"
          aria-pressed={withArchived}
          className="pill aria-pressed:bg-soft px-3"
          onClick={() => onFilter(!withArchived)}
        >
          <Icon name={withArchived ? "check" : "archive"} size={16} />
          Include archived
        </button>
      </div>
      <div className="min-h-0 flex-1 overflow-y-auto overscroll-contain px-4 pb-[calc(1rem+env(safe-area-inset-bottom))]">
        <p role="status" className="text-hint text-muted py-2">
          {!shown && `Type a word from any message${pads?.on ? " or pad" : ""}.`}
          {shown?.hits === null && "The search did not get through. Try again."}
          {shown?.hits?.length === 0 &&
            `Nothing says “${shown.q.trim()}”${shown.withArchived ? "" : " in the threads that are not archived"}.`}
        </p>
        <ol>
          {shown?.hits?.map((hit) =>
            hit.kind === "pad" ? (
              <PadRow key={`${hit.key}/${hit.line}`} hit={hit} today={today} />
            ) : (
              <li key={hit.message ?? hit.thread} className="border-line border-b">
                <Link
                  to={`/chat/${hit.thread}${hit.message ? `?m=${hit.message}` : ""}`}
                  className="row grid-cols-[minmax(0,1fr)_auto]"
                >
                  <span className="min-w-0">
                    <span className="flex items-center gap-2">
                      <span className="truncate font-semibold">
                        <CodeWords text={hit.title} still />
                      </span>
                      {hit.archived && <ArchivedMark />}
                    </span>
                    {hit.message && (
                      <span className="text-hint text-muted line-clamp-2 [overflow-wrap:anywhere]">
                        {hit.author === "person" ? "You" : bot}:{" "}
                        {hit.parts.map((part, i) =>
                          part.hit ? (
                            <mark
                              // The parts of a found line never move.
                              // oxlint-disable-next-line react/no-array-index-key
                              key={i}
                              className="text-ink bg-transparent font-bold underline"
                            >
                              {part.text}
                            </mark>
                          ) : (
                            part.text
                          ),
                        )}
                      </span>
                    )}
                  </span>
                  <span className="text-hint text-muted">{age(hit.at, now)}</span>
                </Link>
              </li>
            ),
          )}
        </ol>
      </div>
    </dialog>
  );
}
