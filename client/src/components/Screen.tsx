import type { ReactNode, Ref, UIEvent } from "react";
import { useDeskState } from "@/lib/desk-context.ts";
import { Nav } from "./Nav.tsx";
import { PresenceLine } from "./PresenceLine.tsx";

/** A screen that is one column, with what the bot is doing above it and the way to the others below. */
export function Screen({
  now,
  bars,
  hasNav = true,
  scroller,
  onScroll,
  children,
}: {
  now: number;
  /** What stays in view under the part that scrolls. */
  bars?: ReactNode;
  /** Not while a phone's keyboard takes the room. */
  hasNav?: boolean;
  scroller?: Ref<HTMLDivElement>;
  onScroll?: (event: UIEvent<HTMLElement>) => void;
  children: ReactNode;
}) {
  const { connected, list } = useDeskState();
  return (
    // As in ChatPage: clipped, and what scrolls is `relative`, so nothing moves the app in its window.
    <div className="relative flex h-(--app-height) flex-col overflow-clip">
      <PresenceLine now={now} />
      <main className="contents">
        <div
          ref={scroller}
          onScroll={onScroll}
          // The room of a scroll bar is kept, so a long page stands where a short one does. Where the
          // column is centered it is kept on both sides.
          className="relative min-h-0 flex-1 overflow-y-auto overscroll-contain [scrollbar-gutter:stable] md:[scrollbar-gutter:stable_both-edges]"
        >
          <div className="mx-auto w-full max-w-2xl px-[max(1rem,env(safe-area-inset-left))] pt-4 pb-10">
            {children}
          </div>
        </div>
        {!connected && (
          // Under what scrolls, so nothing moves when it comes and goes.
          <div className="border-line border-t">
            <p
              role="status"
              className="text-hint mx-auto w-full max-w-2xl px-[max(1rem,env(safe-area-inset-left))] py-1.5"
            >
              Reconnecting. What you see may be behind.
            </p>
          </div>
        )}
        {bars}
      </main>
      {hasNav && (
        <div className="border-line border-t pb-[calc(0.25rem+env(safe-area-inset-bottom))]">
          <div className="mx-auto flex max-w-2xl justify-center px-4">
            <Nav unread={list?.unread ?? 0} />
          </div>
        </div>
      )}
    </div>
  );
}
