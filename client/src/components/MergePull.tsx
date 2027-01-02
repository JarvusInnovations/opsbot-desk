import type { Mergeable, Reference, YourStep } from "@opsbot-desk/server/api";
import { inTheWay } from "@opsbot-desk/server/in-the-way";
import { useEffect, useId, useRef, useState } from "react";
import { useDesk, useDeskState } from "@/lib/desk-context.ts";

/** Why there is no button, where GitHub would not merge it. */
const WHY_NOT: Record<Exclude<Mergeable["state"], "ready">, string> = {
  conflicts: "It cannot be merged: it has conflicts with the branch it goes into.",
  blocked:
    "It cannot be merged yet: the rules of the branch it goes into are not met. That can be a check or a review.",
  behind: "It cannot be merged yet: its branch has to be brought up to date first.",
  draft: "It cannot be merged yet: it is a draft.",
  working_out: "GitHub is working out whether it can be merged.",
};

const MAIN =
  "pill bg-ink text-page border-ink disabled:cursor-default disabled:opacity-50 aria-disabled:cursor-default aria-disabled:opacity-50";

/**
 * Merges the pull request a step leads to, on the person's tap, and marks the step as done. Nothing
 * is shown where the person gave no token to merge with. When a check failed or goes on, the first
 * tap only names it, and a second one merges all the same.
 */
export function MergePull({
  step,
  pull,
  words,
  value,
  missing,
  onMissing,
}: {
  step: YourStep;
  pull: Reference;
  /** What the person typed so far, which is sent along as with a Done. */
  words: string;
  value: string;
  /** What has to be entered before any Done. */
  missing: string | null;
  onMissing: () => void;
}) {
  const desk = useDesk();
  const pending = useDeskState().merges[step.id];
  const id = useId();
  /** The commit a second tap is asked for. With another one it starts afresh. */
  const [asking, setAsking] = useState<string | null>(null);
  const [back, setBack] = useState(false);
  const box = useRef<HTMLDivElement>(null);
  const first = useRef<HTMLButtonElement>(null);
  const { merge } = pull;
  const against = inTheWay(pull);
  const isAsking = merge?.state === "ready" && asking === merge.head && against.length > 0;
  useEffect(() => {
    if (isAsking) {
      // The box and not its button, or a key pressed twice would merge over what it names.
      box.current?.focus({ preventScroll: true });
    } else if (back) {
      first.current?.focus({ preventScroll: true });
    }
  }, [isAsking, back]);

  const isSending = pending?.state === "sending";
  const problem = pending?.state === "failed" && (
    <p role="alert" className="text-hint mt-3 [overflow-wrap:anywhere]">
      <b>{pending.isUnclear ? "It is not known whether it was merged." : "It was not merged."}</b>{" "}
      {pending.problem}
    </p>
  );
  if (!merge) {
    return problem || null;
  }
  if (merge.state !== "ready") {
    return (
      <>
        {problem}
        <p data-merge={merge.state} className="text-hint text-muted mt-3 [overflow-wrap:anywhere]">
          {WHY_NOT[merge.state]}
        </p>
      </>
    );
  }
  const send = (over: string[]) => {
    setAsking(null);
    void desk.mergeStep(step, {
      sha: merge.head,
      ...(over.length > 0 ? { over } : {}),
      ...(words ? { words } : {}),
      ...(value ? { value } : {}),
    });
  };

  return (
    <div data-merge="ready">
      {problem}
      {isAsking ? (
        <div
          ref={box}
          role="group"
          tabIndex={-1}
          aria-labelledby={`${id}-against`}
          className="border-ink bg-card rounded-input mt-3 border px-3 py-2"
          onKeyDown={(event) => {
            if (event.key === "Escape") {
              // Or it would close the drawer beside the chat as well.
              event.stopPropagation();
              setBack(true);
              setAsking(null);
            }
          }}
        >
          <p id={`${id}-against`} className="font-semibold">
            Merge it all the same?
          </p>
          <ul id={`${id}-list`} className="mt-1 list-disc pl-5">
            {against.map((line) => (
              <li key={line} className="[overflow-wrap:anywhere]">
                {line}
              </li>
            ))}
          </ul>
          <div className="mt-3 flex flex-wrap items-center gap-2">
            <button
              type="button"
              className={MAIN}
              aria-describedby={`${id}-list`}
              onClick={() => send(against)}
            >
              Merge all the same
            </button>
            <button
              type="button"
              className="quiet"
              onClick={() => {
                setBack(true);
                setAsking(null);
              }}
            >
              Back
            </button>
          </div>
        </div>
      ) : (
        <button
          ref={first}
          type="button"
          className={`${MAIN} mt-3`}
          disabled={isSending}
          // Not `disabled`, so that it can have the focus and a screen reader says why.
          aria-disabled={missing !== null}
          aria-describedby={`${id}-what`}
          onClick={() => {
            if (missing !== null) {
              onMissing();
            } else if (against.length > 0) {
              setBack(false);
              setAsking(merge.head);
            } else {
              send([]);
            }
          }}
        >
          {isSending ? "Merging…" : "Merge, and mark as done"}
        </button>
      )}
      <p id={`${id}-what`} className="text-hint text-muted mt-1 [overflow-wrap:anywhere]">
        {missing === null
          ? `A merge commit of ${merge.head.slice(0, 7)}, in your name. It cannot be undone here.`
          : `Enter ${missing} first`}
      </p>
    </div>
  );
}
