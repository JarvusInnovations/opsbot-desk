import { type ThreadPlace, UNKNOWN, threadsIn } from "@opsbot-desk/server/threads";
import { type ReactNode, useContext } from "react";
import { Link } from "react-router";
import { useNow } from "@/lib/desk-context.ts";
import { needsCount } from "@/lib/open-items.ts";
import { ThreadLinksContext, linkTo } from "@/lib/thread-links.ts";
import { cn } from "@/lib/utils.ts";
import { CodeWords } from "./Code.tsx";
import { Icon } from "./Icon.tsx";

const LOOK =
  "text-label inline-flex max-w-full items-center gap-1 rounded-full border px-2 py-0.5 align-middle font-normal no-underline";

/**
 * Another chat among words: its icon and what it is called now, and whether something in it is unread or
 * needs the person. One that is archived is muted and says so. It leads to the chat.
 */
export function ThreadChip({ place }: { place: ThreadPlace }) {
  const { thread, links } = useContext(ThreadLinksContext);
  const now = useNow();
  const link = links?.get(place.thread);
  if (!link) {
    return <span className="text-muted">{links ? UNKNOWN : "another thread"}</span>;
  }
  const { title, icon, archived } = link;
  const needs = needsCount(link.needs, now) > 0;
  const unread = link.unread > 0;
  const to = linkTo(link, place.message);
  const inside = (
    <>
      <span className="sr-only">Thread: </span>
      {icon ? (
        <span aria-hidden="true" className={cn("emoji", archived && "opacity-60 grayscale")}>
          {icon}
        </span>
      ) : (
        <Icon name="chat" size={14} />
      )}
      <span className={cn("min-w-0 truncate", unread ? "font-extrabold" : "font-semibold")}>
        <CodeWords text={title} still />
      </span>
      {unread && (
        <span className="bg-ink size-1.5 shrink-0 rounded-full">
          <span className="sr-only">, unread</span>
        </span>
      )}
      {needs && (
        <span className="text-ink inline-flex shrink-0 items-center gap-1">
          <span className="sr-only">, </span>
          <span className="bg-go size-1.5 rounded-full" />
          Needs you
        </span>
      )}
      {archived && (
        <span className="inline-flex shrink-0 items-center gap-1">
          <span className="sr-only">, </span>
          <Icon name="archive" size={12} />
          Archived
        </span>
      )}
    </>
  );
  const look = cn(
    LOOK,
    archived ? "border-control text-muted border-dashed" : "border-control bg-card",
  );
  // Of this very chat there is only a message to go to.
  return link.id === thread && !to.includes("?") ? (
    <span title={title} data-archived={archived} className={look}>
      {inside}
    </span>
  ) : (
    <Link
      to={to}
      title={title}
      data-archived={archived}
      className={cn(
        look,
        "hover:border-ink relative after:absolute after:-inset-x-1 after:-inset-y-3",
      )}
    >
      {inside}
    </Link>
  );
}

const asTheyAre = (words: string): ReactNode => words;

/** Words in which each chat that is named is a chip. `rest` draws what is between them. */
export function WithChats({
  text,
  rest = asTheyAre,
}: {
  text: string;
  rest?: (words: string) => ReactNode;
}) {
  const found = threadsIn(text);
  if (found.length === 0) {
    return rest(text);
  }
  const ends = found.map(({ index, length }) => index + length);
  return [
    ...found.map(({ index, ...place }, i) => (
      <span key={index}>
        {rest(text.slice(ends[i - 1] ?? 0, index))}
        <ThreadChip place={place} />
      </span>
    )),
    <span key="rest">{rest(text.slice(ends.at(-1)))}</span>,
  ];
}
