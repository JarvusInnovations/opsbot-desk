import { type ReactNode, useId, useRef } from "react";
import { cn } from "@/lib/utils.ts";
import { Icon } from "./Icon.tsx";

/** What is left of the room under a control for its menu, and more for one with many things in it. */
const MENU_HEIGHT = 160;
const ITEM_HEIGHT = 48;
/** How each thing in it looks. */
export const MENU_ITEM =
  "min-h-tap hover:bg-soft rounded-tight text-hint flex w-full items-center gap-3 px-3 pr-5 font-semibold -outline-offset-3";

/** What a row has no room for. Each child is one thing to do, with the role `menuitem`. */
export function RowMenu({
  label,
  className,
  children,
}: {
  label: string;
  className?: string;
  children: ReactNode;
}) {
  const id = useId();
  const menu = useRef<HTMLDivElement>(null);
  const control = useRef<HTMLButtonElement>(null);
  /** Those that are shown. In a wide row, what stands beside the menu is not in it. */
  const items = () =>
    [...(menu.current?.querySelectorAll<HTMLElement>("[role=menuitem]") ?? [])].filter(
      (item) => item.getClientRects().length > 0,
    );
  return (
    <>
      <button
        type="button"
        ref={control}
        popoverTarget={id}
        aria-haspopup="menu"
        aria-label={label}
        title="More"
        className={cn("icon-button text-muted hover:text-ink", className)}
        onKeyDown={(event) => {
          if (event.key === "ArrowDown") {
            event.preventDefault();
            menu.current?.showPopover({ source: event.currentTarget });
          } else if (event.key === "Escape" && menu.current?.matches(":popover-open")) {
            // It is open, and the focus is not in it yet. The page would leave the view.
            event.stopPropagation();
            event.preventDefault();
            menu.current.hidePopover();
          }
        }}
      >
        <Icon name="more" size={22} />
      </button>
      <div
        ref={menu}
        id={id}
        popover="auto"
        role="menu"
        tabIndex={-1}
        aria-label={label}
        className="border-control bg-card text-ink rounded-input fixed inset-auto m-0 max-h-[calc(100dvh-1rem)] max-w-[calc(100vw-1rem)] overflow-y-auto border p-1"
        onBeforeToggle={({ newState }) => {
          const box = menu.current;
          const at = control.current?.getBoundingClientRect();
          if (newState === "open" && box && at) {
            const height = Math.max(MENU_HEIGHT, box.childElementCount * ITEM_HEIGHT);
            const isBelow = at.bottom + height < window.innerHeight;
            box.style.right = `${Math.max(8, document.documentElement.clientWidth - at.right)}px`;
            // A long one may have room neither under its control nor over it.
            const isAbove = !isBelow && at.top > height;
            const top = isBelow ? at.bottom : Math.max(8, window.innerHeight - height - 16);
            box.style.top = isAbove ? "auto" : `${top}px`;
            box.style.bottom = isAbove ? `${window.innerHeight - at.top}px` : "auto";
          }
        }}
        onToggle={({ newState }) => {
          if (newState === "open") {
            items()[0]?.focus({ preventScroll: true });
          }
        }}
        onClick={() => menu.current?.hidePopover()}
        onKeyDown={(event) => {
          const step = { ArrowDown: 1, ArrowUp: -1 }[event.key];
          if (step) {
            event.preventDefault();
            const all = items();
            const now = all.findIndex((item) => item === document.activeElement);
            all.at((now + step) % all.length)?.focus({ preventScroll: true });
          } else if (event.key === "Escape" || event.key === "Tab") {
            // The page would leave the view.
            event.stopPropagation();
            event.preventDefault();
            menu.current?.hidePopover();
          }
        }}
      >
        {children}
      </div>
    </>
  );
}
