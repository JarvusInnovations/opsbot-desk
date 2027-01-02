import type { Presence, ThreadSummary } from "@opsbot-desk/server/api";
import { useContext } from "react";
import { NavLink } from "react-router";
import type { PendingArchive } from "@/lib/desk.ts";
import { age } from "@/lib/format.ts";
import { gist } from "@/lib/gist.ts";
import { leavingOf, useMenuFocus } from "@/lib/leaving.ts";
import { needsCount, needsWords } from "@/lib/open-items.ts";
import { OwedContext, owedLine } from "@/lib/owed.ts";
import { pendingLine } from "@/lib/stage.ts";
import { cn } from "@/lib/utils.ts";
import { openWorkLine } from "@/lib/work.ts";
import { Leaving, NotMoved, ThreadMenu } from "./Archive.tsx";
import { CodeWords } from "./Code.tsx";
import { Icon } from "./Icon.tsx";
import { NeedsMark } from "./NeedsMark.tsx";
import { StartedMark } from "./Started.tsx";
import { StateIcon } from "./StateIcon.tsx";
import { Working } from "./Working.tsx";

export function ThreadRow({
  thread,
  presence,
  archiving,
  bot,
  now,
}: {
  thread: ThreadSummary;
  /** What the bot is doing. It decides how a message that waits is shown. */
  presence: Presence | null;
  /** Set while the person archives it, and when that did not work. */
  archiving?: PendingArchive | undefined;
  bot: string;
  now: number;
}) {
  const unread = thread.unread > 0;
  const pending = pendingLine(thread.pending, presence, bot, now);
  const work = openWorkLine(thread.work, now);
  const needs = needsCount(thread.needs, now);
  const owed = owedLine(thread.owed, now, useContext(OwedContext));
  const workers = thread.work?.open ?? 0;
  // A step that was put off can need them again, and nothing tells.
  const isReady = thread.ready && needs === 0;
  const more = useMenuFocus(archiving, "row");
  const leaving = leavingOf(archiving);
  if (leaving) {
    return (
      <li className="border-line border-b">
        <Leaving thread={thread} pending={leaving} at="row" />
      </li>
    );
  }
  return (
    <li className="border-line relative border-b">
      <NavLink
        to={`/chat/${thread.id}`}
        className={({ isActive }) =>
          cn(
            // The menu has the room at the right, over the row and not in the link.
            "row grid-cols-[1.5rem_minmax(0,1fr)_auto] gap-x-2.5 pr-11",
            isActive && "bg-soft shadow-[inset_3px_0_var(--color-ink)]",
          )
        }
      >
        {thread.icon ? (
          // The title says it all to a screen reader.
          <span aria-hidden="true" className="emoji self-start pt-0.5 text-[1.2rem]">
            {thread.icon}
          </span>
        ) : (
          <Icon
            name="chat"
            className={cn("text-muted mt-1 size-[1.15rem]", unread && "text-ink")}
          />
        )}
        <span className="min-w-0">
          <span className={cn("block truncate font-semibold", unread && "font-extrabold")}>
            <CodeWords text={thread.title} still />
          </span>
          <span className="text-hint text-muted block truncate">{gist(thread, bot)}</span>
          <span className="text-hint mt-0.5 flex flex-wrap items-center gap-x-3 gap-y-0.5">
            <span className="border-control text-label text-muted rounded-full border border-dashed px-2 leading-normal">
              Unfiled
            </span>
            {thread.started_by === "bot" && <StartedMark bot={bot} />}
            {needs > 0 && (
              <span role="img" aria-label={needsWords(needs)} title={needsWords(needs)}>
                <NeedsMark className="border-ink text-label rounded-full border px-2 leading-normal">
                  {needs}
                </NeedsMark>
              </span>
            )}
            {isReady && (
              <span className="text-label text-muted inline-flex items-center gap-1 whitespace-nowrap">
                <Icon name="done" size={16} className="text-done" />
                Ready to archive
              </span>
            )}
            {owed && (
              <span
                role="img"
                aria-label={owed.words}
                title={owed.words}
                data-stale={owed.isStale}
                className={cn(
                  "text-label inline-flex items-center gap-1 whitespace-nowrap",
                  owed.isStale ? "font-bold" : "text-muted",
                )}
              >
                <Icon name="owed" size={16} />
                {owed.text}
              </span>
            )}
            {pending && (
              <span
                role="img"
                aria-label={pending.words}
                title={pending.words}
                className="text-muted"
              >
                <StateIcon state={pending.state} />
              </span>
            )}
            {work && (
              <span
                role="img"
                aria-label={work.words}
                title={work.words}
                className="text-muted inline-flex items-center gap-1"
              >
                <StateIcon state={work.state} />
                {workers > 1 && <span className="text-label font-bold">{workers}</span>}
              </span>
            )}
            {thread.last?.run === "live" && (
              <span className="inline-flex items-center gap-1.5">
                <Working />
                Working
              </span>
            )}
          </span>
        </span>
        <span className="text-hint text-muted grid content-start justify-items-end gap-1 pt-0.5">
          {age(thread.updated_at, now)}
          {unread && (
            <span className="bg-ink text-page text-label min-w-[1.35rem] rounded-full px-1.5 text-center leading-[1.35rem] font-bold">
              <span className="sr-only">unread </span>
              {thread.unread}
            </span>
          )}
        </span>
      </NavLink>
      <ThreadMenu
        ref={more}
        thread={thread}
        from="row"
        bot={bot}
        now={now}
        className="absolute top-2 -right-3"
      />
      <NotMoved problem={archiving?.problem} />
    </li>
  );
}
