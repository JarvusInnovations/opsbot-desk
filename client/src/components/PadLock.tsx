import { type Ref, useState } from "react";
import type { Kept } from "@/lib/pad-draft.ts";
import type { OpenPad, PadState } from "@/lib/pads.ts";
import { Icon } from "./Icon.tsx";
import { CopyBox } from "./StepCard.tsx";

function wordsOf({ reading, lock }: PadState): string {
  const by = lock && !lock.mine ? lock.name : null;
  if (reading === "stale") {
    return "This pad was changed somewhere else while you typed. Here is what is saved now.";
  }
  if (reading === "lost") {
    return by
      ? `This pad is now being edited on ${by}, and no longer here.`
      : "This pad was taken over by another device.";
  }
  return `Editing on ${by ?? "another device"}`;
}

/**
 * Why nothing can be typed, and the way to do so after all. It has the place of the save bar, which
 * is never there with it, so the day above does not move when it comes.
 */
export function PadLockNotice({
  pad,
  state,
  ref,
  onFocus,
}: {
  pad: OpenPad;
  state: PadState;
  onFocus: () => void;
  /** Gets the focus when the line that had it can no longer be typed in. */
  ref: Ref<HTMLDivElement>;
}) {
  const [problem, setProblem] = useState<string | null>(null);
  const [isTaking, setIsTaking] = useState(false);
  const take = async () => {
    setIsTaking(true);
    setProblem(await pad.take());
    setIsTaking(false);
  };
  return (
    <div role="status">
      {state.reading && (
        <div
          ref={ref}
          tabIndex={-1}
          onFocus={onFocus}
          className="border-control bg-card border-t py-1 -outline-offset-3"
        >
          <div className="mx-auto flex w-full max-w-2xl items-center gap-3 px-[max(1rem,env(safe-area-inset-left))]">
            <p className="text-hint min-w-0 flex-1 font-semibold">
              {wordsOf(state)}
              {problem && <span className="block font-normal">{problem}</span>}
            </p>
            <button
              type="button"
              className="pill shrink-0"
              disabled={isTaking}
              onClick={() => void take()}
            >
              Edit here
            </button>
          </div>
        </div>
      )}
    </div>
  );
}

const WHY: Record<Kept["why"], string> = {
  discarded: "You discarded something you had typed here.",
  lost: "What you typed here was not saved:",
  unsaved: "What you typed here the last time was not saved:",
};
const LABEL: Record<Kept["why"], string> = {
  discarded: "What you discarded",
  lost: "Your unsaved text",
  unsaved: "Your text from the last time",
};

/** Text that is in no pad, beside the one it was typed in. Nothing of it is put back by itself. */
export function KeptText({ pad, state }: { pad: OpenPad; state: PadState }) {
  return state.kept.map((one) => {
    const { id, why, body } = one;
    const canRestore = pad.canRestore(one);
    const text = <CopyBox label={LABEL[why]} text={body} />;
    return (
      <section
        key={id}
        aria-label={LABEL[why]}
        className="border-control rounded-input mb-3 border border-dashed px-3.5 py-2"
      >
        <div className="flex items-center gap-2">
          <Icon name="file" size={18} />
          <p className="text-hint min-w-0 flex-1">{WHY[why]}</p>
          <button
            type="button"
            className="icon-button -mr-2"
            title="Remove"
            aria-label={`Remove: ${LABEL[why]}`}
            onClick={() => {
              pad.drop(id);
              if (!pad.state().reading) {
                pad.goTo();
              }
            }}
          >
            <Icon name="close" size={18} />
          </button>
        </div>
        {why !== "discarded" && text}
        {canRestore && (
          <button
            type="button"
            className="pill px-3.5"
            onClick={() => {
              pad.restore(one);
              pad.goTo();
            }}
          >
            {why === "discarded" ? "Restore what you discarded" : "Put it back"}
          </button>
        )}
        {why === "discarded" && (
          <details>
            <summary className="quiet -ml-3 w-fit cursor-pointer list-none [&::-webkit-details-marker]:hidden">
              Show it
            </summary>
            {text}
          </details>
        )}
      </section>
    );
  });
}
