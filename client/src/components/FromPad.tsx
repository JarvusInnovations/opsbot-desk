import type { SentLines } from "@opsbot-desk/server/api";
import { Link } from "react-router";
import { padPath, shortDay, todayIn } from "@/lib/days.ts";
import { useDeskState, useNow } from "@/lib/desk-context.ts";
import { RETURNS } from "@/lib/needs.ts";
import { Icon } from "./Icon.tsx";

/** On a message with lines of a pad: which one, and the way there. */
export function FromPad({ pad }: { pad: SentLines }) {
  const { me } = useDeskState();
  const now = useNow();
  const today = todayIn(me?.pads.time_zone ?? "UTC", now);
  const path = me?.pads.on ? padPath(pad, today) : null;
  const what = (
    <>
      <Icon name="day" size={16} />
      <span className="min-w-0 [overflow-wrap:anywhere]">
        From your pad: {pad.title ? `${pad.title}, ` : ""}
        {shortDay(pad.day, today)}
      </span>
    </>
  );
  const look = "text-hint text-muted mb-1 flex w-fit items-center gap-1.5";
  return path ? (
    <Link
      to={path}
      state={RETURNS}
      className={`${look} decoration-control hover:text-ink relative underline underline-offset-[0.2em] after:absolute after:-inset-x-1 after:-inset-y-2`}
    >
      {what}
    </Link>
  ) : (
    <p className={look}>{what}</p>
  );
}
