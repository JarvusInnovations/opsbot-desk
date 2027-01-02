import { Link, useLocation } from "react-router";
import { DAY, TODOS } from "@/lib/days.ts";
import { useDeskState } from "@/lib/desk-context.ts";
import { Icon } from "./Icon.tsx";

const ENTRY =
  "text-label text-muted rounded-input grid min-h-[3.25rem] flex-1 content-center justify-items-center font-semibold aria-[current=page]:text-ink aria-[current=page]:font-extrabold md:w-24";
const PLACE = "bg-soft ring-line relative rounded-full px-[1.15rem] py-[0.2rem] ring-1 ring-inset";

/** The screens. The day is one of them where the Desk has pads. */
export function Nav({ unread }: { unread: number }) {
  const hasPads = useDeskState().me?.pads.on ?? false;
  const { pathname } = useLocation();
  const isDay = pathname.startsWith(DAY) || pathname === TODOS;
  return (
    <nav aria-label="Screens" className="mt-1 flex w-full justify-center md:w-auto md:shrink-0">
      <Link to="/chat" aria-current={isDay ? undefined : "page"} className={ENTRY}>
        <span className={PLACE}>
          <Icon name="chat" size={24} />
          {unread > 0 && (
            <span
              aria-hidden="true"
              className="bg-ink text-page text-label absolute -top-1 -right-0.5 min-w-5 rounded-full px-1 text-center leading-5 font-bold"
            >
              {unread}
            </span>
          )}
        </span>
        Chat
        {unread > 0 && <span className="sr-only">, {unread} unread</span>}
      </Link>
      {hasPads && (
        <Link to={DAY} aria-current={isDay ? "page" : undefined} className={ENTRY}>
          <span className={PLACE}>
            <Icon name="day" size={24} />
          </span>
          Day
        </Link>
      )}
    </nav>
  );
}
