import type { ThreadSummary } from "@opsbot-desk/server/api";
import { NavLink } from "react-router";
import { age, count } from "@/lib/format.ts";
import { cn } from "@/lib/utils.ts";
import { Icon } from "./Icon.tsx";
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
  bot,
  now,
}: {
  thread: ThreadSummary;
  bot: string;
  now: number;
}) {
  const unread = thread.unread > 0;
  return (
    <li>
      <NavLink
        to={`/chat/${thread.id}`}
        className={({ isActive }) =>
          cn(
            "border-line hover:bg-soft grid min-h-15 grid-cols-[1.15rem_minmax(0,1fr)_auto] gap-x-3 border-b py-2 -outline-offset-3",
            isActive && "bg-soft shadow-[inset_3px_0_var(--color-ink)]",
          )
        }
      >
        <Icon name="chat" className={cn("text-muted mt-1 size-[1.15rem]", unread && "text-ink")} />
        <span className="min-w-0">
          <span className={cn("block truncate font-semibold", unread && "font-extrabold")}>
            {thread.title}
          </span>
          <span className="text-hint text-muted block truncate">{gist(thread, bot)}</span>
          <span className="text-hint mt-0.5 flex items-center gap-3">
            <span className="border-control text-label text-muted rounded-full border border-dashed px-2 leading-normal">
              Unfiled
            </span>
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
