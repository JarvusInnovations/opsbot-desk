import { Link, matchPath, useLocation } from "react-router";
import { EVENT_PAD, FRONT, TODOS } from "@/lib/days.ts";
import { CHATS } from "@/lib/needs.ts";
import { Icon } from "./Icon.tsx";

const ENTRY =
  "text-label text-muted rounded-input grid min-h-[3.25rem] flex-1 content-center justify-items-center font-semibold aria-[current=page]:text-ink aria-[current=page]:font-extrabold md:w-24";
const PLACE = "bg-soft ring-line relative rounded-full px-[1.15rem] py-[0.2rem] ring-1 ring-inset";

/** The screens: the front page, and the chats. The open todos and the notes of an event are a part of the first. */
export function Nav({ unread }: { unread: number }) {
  const { pathname } = useLocation();
  const isFront =
    pathname === FRONT || pathname === TODOS || matchPath(EVENT_PAD, pathname) !== null;
  return (
    <nav aria-label="Screens" className="mt-1 flex w-full justify-center md:w-auto md:shrink-0">
      <Link to={FRONT} aria-current={isFront ? "page" : undefined} className={ENTRY}>
        <span className={PLACE}>
          <Icon name="day" size={24} />
        </span>
        Today
      </Link>
      <Link to={CHATS} aria-current={isFront ? undefined : "page"} className={ENTRY}>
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
    </nav>
  );
}
