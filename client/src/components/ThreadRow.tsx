import type { Presence, ThreadSummary } from "@opsbot-desk/server/api";
import { useContext } from "react";
import { NavLink } from "react-router";
import { age, count } from "@/lib/format.ts";
import { needsCount, needsWords } from "@/lib/open-items.ts";
import { OwedContext, owedLine } from "@/lib/owed.ts";
import { pendingLine } from "@/lib/stage.ts";
import { cn } from "@/lib/utils.ts";
import { openWorkLine } from "@/lib/work.ts";
import { Icon } from "./Icon.tsx";
import { NeedsMark } from "./NeedsMark.tsx";
import { StateIcon } from "./StateIcon.tsx";
import { Working } from "./Working.tsx";

/** The last thing said, in one line. */
function gist({ last }: ThreadSummary, bot: string): string {
  if (!last) {
    return "Nothing said yet";
  }
  const who = last.author === "person" ? "You" : bot;
  if (last.run === "live") {
    return `${who}: ${last.step ?? "Working"}…`;
  }
  if (last.run === "stopped") {
    return `${who}: Stopped`;
  }
  const text = last.text.replaceAll(/\*\*|`/gu, "");
  return `${who}: ${text || (last.files ? count(last.files, "attachment") : "Sent a card")}`;
}

export function ThreadRow({
  thread,
  presence,
  bot,
  now,
}: {
  thread: ThreadSummary;
  /** What the bot is doing. It decides how a message that waits is shown. */
  presence: Presence | null;
  bot: string;
  now: number;
}) {
  const unread = thread.unread > 0;
  const pending = pendingLine(thread.pending, presence, bot, now);
  const work = openWorkLine(thread.work, now);
  const needs = needsCount(thread.needs, now);
  const owed = owedLine(thread.owed, now, useContext(OwedContext));
  const workers = thread.work?.open ?? 0;
  return (
    <li className="border-line border-b">
      <NavLink
        to={`/chat/${thread.id}`}
        className={({ isActive }) =>
          cn(
            "row grid-cols-[1.5rem_minmax(0,1fr)_auto] gap-x-2.5",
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
            {thread.title}
          </span>
          <span className="text-hint text-muted block truncate">{gist(thread, bot)}</span>
          <span className="text-hint mt-0.5 flex flex-wrap items-center gap-x-3 gap-y-0.5">
            <span className="border-control text-label text-muted rounded-full border border-dashed px-2 leading-normal">
              Unfiled
            </span>
            {needs > 0 && (
              <span role="img" aria-label={needsWords(needs)} title={needsWords(needs)}>
                <NeedsMark className="border-ink text-label rounded-full border px-2 leading-normal">
                  {needs}
                </NeedsMark>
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
    </li>
  );
}
