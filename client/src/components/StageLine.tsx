import type { Line } from "@/lib/stage.ts";
import { cn } from "@/lib/utils.ts";
import { CodeWords } from "./Code.tsx";
import { StateIcon } from "./StateIcon.tsx";

/** How far what the person sent has come, in one quiet line. */
export function StageLine({
  line,
  iconFirst = false,
  className,
}: {
  line: Line;
  /** The drawing is at the edge, so it stays in one place while the words change. */
  iconFirst?: boolean;
  className?: string;
}) {
  const icon = <StateIcon state={line.state} />;
  return (
    <p
      role="status"
      aria-live="polite"
      className={cn("text-label text-muted flex items-end gap-1.5", className)}
    >
      {iconFirst && icon}
      <span className="min-w-0 [overflow-wrap:anywhere]">
        <CodeWords text={line.words} still />
      </span>
      {!iconFirst && icon}
    </p>
  );
}
