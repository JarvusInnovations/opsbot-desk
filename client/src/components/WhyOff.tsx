import { useDeskState } from "@/lib/desk-context.ts";
import { Icon } from "./Icon.tsx";

/** Why approvals are off on this Desk, one tap away from where it is said that they are. */
export function WhyOff() {
  const reasons = useDeskState().me?.approvals.reasons ?? [];
  return (
    <details>
      <summary className="min-h-tap min-w-tap hover:text-ink decoration-control flex w-fit cursor-pointer list-none items-center gap-1 underline underline-offset-[0.2em] [&::-webkit-details-marker]:hidden">
        <Icon name="down" size={16} />
        Why
      </summary>
      <ul className="grid gap-2 pb-1">
        {reasons.map((reason) => (
          <li key={reason} className="[overflow-wrap:anywhere]">
            {reason}
          </li>
        ))}
      </ul>
    </details>
  );
}
