import { useNow } from "@/lib/desk-context.ts";
import { type OpenPad, type PadState, SAVE_MS } from "@/lib/pads.ts";
import { Icon } from "./Icon.tsx";

/** How long until it saves by itself. Only this moves, so a screen reader is not told each second. */
function Countdown({ saveAt }: { saveAt: number }) {
  const now = useNow(250);
  const seconds = Math.ceil((saveAt - now) / 1000);
  // The clock of the page moves on in steps, and the time to save with each letter.
  return <>{Math.min(SAVE_MS / 1000, Math.max(1, seconds))} s</>;
}

/** There while something is not saved. */
export function SaveBar({
  pad,
  state,
  onLeave,
}: {
  pad: OpenPad;
  state: PadState;
  /** A button of it was pressed with the keyboard, and will be gone. */
  onLeave: () => void;
}) {
  const { isDirty, isSaving, saveAt, saveProblem } = state;
  const press = (does: () => void) => ({
    type: "button" as const,
    // The line that is typed in keeps the focus.
    onPointerDown: (event: React.PointerEvent) => event.preventDefault(),
    onMouseDown: (event: React.MouseEvent) => event.preventDefault(),
    onClick: (event: React.MouseEvent) => {
      const hadFocus = event.currentTarget === document.activeElement;
      does();
      if (hadFocus) {
        onLeave();
      }
    },
  });
  return (
    <>
      <p role="status" className="sr-only">
        {isDirty && !saveProblem ? "Unsaved changes" : ""}
      </p>
      {isDirty && (
        <div
          role="group"
          aria-label="Unsaved changes"
          className="border-control bg-card flex items-center gap-2 border-t py-1"
        >
          <div className="mx-auto flex w-full max-w-2xl items-center gap-2 px-[max(1rem,env(safe-area-inset-left))]">
            <div className="text-hint min-w-0 flex-1">
              {saveProblem && (
                <p role="alert" className="flex items-center gap-2 font-semibold">
                  <Icon name="alert" size={18} />
                  <span className="min-w-0 [overflow-wrap:anywhere]">Not saved. {saveProblem}</span>
                </p>
              )}
              {!saveProblem && (
                <p>
                  {isSaving ? (
                    "Saving"
                  ) : saveAt ? (
                    <>
                      Saves in <Countdown saveAt={saveAt} />
                    </>
                  ) : (
                    "Not saved yet"
                  )}
                </p>
              )}
            </div>
            <button {...press(() => pad.discard())} disabled={isSaving} className="quiet">
              Discard
            </button>
            <button
              {...press(() => void pad.save())}
              disabled={isSaving}
              className="pill shrink-0"
              title="Save now (Ctrl+S or Cmd+S)"
            >
              Save now
            </button>
          </div>
        </div>
      )}
    </>
  );
}
