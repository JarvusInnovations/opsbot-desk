import type { ThreadLink, ThreadSummary } from "@opsbot-desk/server/api";
import { type ReactNode, useContext, useMemo } from "react";
import { OwedContext } from "@/lib/owed.ts";
import { ThreadLinksContext } from "@/lib/thread-links.ts";
import { Icon } from "./Icon.tsx";
import { ThreadChip } from "./ThreadChip.tsx";

/** What the chips in the open chat and in its header look up. */
export function ThreadLinks({
  thread,
  links,
  children,
}: {
  thread: string;
  links: ThreadLink[] | null;
  children: ReactNode;
}) {
  const known = useMemo(
    () => ({ thread, links: links && new Map(links.map((link) => [link.id, link])) }),
    [thread, links],
  );
  return <ThreadLinksContext value={known}>{children}</ThreadLinksContext>;
}

/** On the row of a chat that the bot started. Only a drawing, so the row stays as high as the others. */
export function StartedMark({ bot }: { bot: string }) {
  const words = `Started by ${bot}`;
  return (
    <span role="img" aria-label={words} title={words} className="text-muted">
      <Icon name="byBot" size={16} />
    </span>
  );
}

/** In words, in the header of the chat, with the one it grew out of. */
export const StartedLine = ({ from, bot }: { from: ThreadSummary["from"]; bot: string }) => (
  <p className="text-hint text-muted flex w-full flex-wrap items-center gap-x-2 gap-y-1">
    <span className="inline-flex min-w-0 items-center gap-1">
      <Icon name="byBot" size={16} />
      <span className="truncate">Started by {bot}</span>
    </span>
    {from && (
      <span className="inline-flex max-w-full min-w-0 items-center gap-2">
        from
        <ThreadChip place={from} />
      </span>
    )}
  </p>
);

/** In the chat it grew out of: one line under the message, which leads to the new one. */
export function StartedCard({ thread }: { thread: string }) {
  const { bot } = useContext(OwedContext);
  return (
    <p className="text-hint text-muted mt-2 flex flex-wrap items-center gap-x-2 gap-y-1">
      <span className="inline-flex items-center gap-1">
        <Icon name="byBot" size={16} />
        {bot} started a thread
      </span>
      <ThreadChip place={{ thread, message: null }} />
    </p>
  );
}
