import { useDeskState } from "@/lib/desk-context.ts";
import { presenceLine } from "@/lib/stage.ts";

/** What the bot is doing, at the top of the Desk whatever is open under it. */
export function PresenceLine({ now }: { now: number }) {
  const { me } = useDeskState();
  return (
    <p
      role="status"
      aria-live="polite"
      aria-label="What the bot is doing"
      className="border-line text-label text-muted min-h-[calc(1.75rem+env(safe-area-inset-top))] shrink-0 truncate border-b px-[max(1rem,env(safe-area-inset-left))] pt-[calc(0.3rem+env(safe-area-inset-top))] pb-1"
    >
      {me && presenceLine(me.presence, me.bot, now)}
    </p>
  );
}
