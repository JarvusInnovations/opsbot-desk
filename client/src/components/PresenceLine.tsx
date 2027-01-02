import { useDeskState } from "@/lib/desk-context.ts";
import { presenceLine } from "@/lib/stage.ts";
import { CodeWords } from "./Code.tsx";
import { StateIcon } from "./StateIcon.tsx";

/** What the bot is doing, at the top of the Desk whatever is open under it. */
export function PresenceLine({ now }: { now: number }) {
  const { me } = useDeskState();
  const line = me && presenceLine(me.presence, me.bot, now);
  return (
    <p
      role="status"
      aria-live="polite"
      aria-label="What the bot is doing"
      className="border-line text-label text-muted min-h-[calc(1.75rem+env(safe-area-inset-top))] flex shrink-0 gap-1.5 border-b px-[max(1rem,env(safe-area-inset-left))] pt-[calc(0.3rem+env(safe-area-inset-top))] pb-1"
    >
      {line && (
        <>
          <StateIcon state={line.state} />
          <span className="min-w-0 truncate">
            <CodeWords text={line.words} still />
          </span>
        </>
      )}
    </p>
  );
}
