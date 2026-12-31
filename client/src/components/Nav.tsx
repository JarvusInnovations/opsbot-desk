import { NavLink } from "react-router";
import { cn } from "@/lib/utils.ts";
import { Icon } from "./Icon.tsx";

/** The screens. There is one until Today and Everything are built. */
export function Nav({ unread }: { unread: number }) {
  return (
    <nav aria-label="Screens" className="mt-1 w-full md:w-28 md:shrink-0">
      <NavLink
        to="/chat"
        className={({ isActive }) =>
          cn(
            "text-label text-muted rounded-input grid min-h-[3.25rem] content-center justify-items-center font-semibold",
            isActive && "text-ink font-extrabold",
          )
        }
      >
        <span className="bg-soft ring-line relative rounded-full px-[1.15rem] py-[0.2rem] ring-1 ring-inset">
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
      </NavLink>
    </nav>
  );
}
