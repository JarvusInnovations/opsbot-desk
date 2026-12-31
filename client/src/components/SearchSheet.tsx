import type { SearchHit } from "@opsbot-desk/server/api";
import { useEffect, useRef, useState } from "react";
import { Link } from "react-router";
import { api } from "@/lib/api.ts";
import { age } from "@/lib/format.ts";
import { Icon } from "./Icon.tsx";

type Found = { q: string; hits: SearchHit[] | null };

/** Search over every message. The words are in the address, so back closes and reload keeps it. */
export function SearchSheet({
  q,
  bot,
  now,
  onType,
  onClose,
}: {
  q: string;
  bot: string;
  now: number;
  onType: (q: string) => void;
  onClose: () => void;
}) {
  const dialog = useRef<HTMLDialogElement>(null);
  const [found, setFound] = useState<Found | null>(null);

  useEffect(() => {
    dialog.current?.showModal();
  }, []);
  useEffect(() => {
    if (!q.trim()) {
      return;
    }
    let current = true;
    const timer = setTimeout(() => {
      api.search(q).then(
        ({ hits }) => current && setFound({ q, hits }),
        () => current && setFound({ q, hits: null }),
      );
    }, 150);
    return () => {
      current = false;
      clearTimeout(timer);
    };
  }, [q]);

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
          <span className="sr-only">Search messages</span>
          <input
            type="search"
            value={q}
            placeholder="Search messages"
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
      <div className="min-h-0 flex-1 overflow-y-auto overscroll-contain px-4 pb-[calc(1rem+env(safe-area-inset-bottom))]">
        <p role="status" className="text-hint text-muted py-2">
          {!shown && "Type a word from any message."}
          {shown?.hits === null && "The search did not get through. Try again."}
          {shown?.hits?.length === 0 && `Nothing says “${shown.q.trim()}”.`}
        </p>
        <ol>
          {shown?.hits?.map((hit) => (
            <li key={hit.message ?? hit.thread}>
              <Link
                to={`/chat/${hit.thread}${hit.message ? `?m=${hit.message}` : ""}`}
                className="border-line hover:bg-soft grid min-h-15 grid-cols-[minmax(0,1fr)_auto] gap-x-3 border-b py-2 -outline-offset-3"
              >
                <span className="min-w-0">
                  <span className="block truncate font-semibold">{hit.title}</span>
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
          ))}
        </ol>
      </div>
    </dialog>
  );
}
