import { useEffect, useId, useRef } from "react";
import { countOf, linesWords } from "@/lib/arrange.ts";
import { goingWith } from "@/lib/choose.ts";
import { LINE_ACTIONS, copyAlone, useBackToText, useBot } from "@/lib/line-actions.ts";
import type { Line } from "@/lib/outline.ts";
import type { OpenPad, PadState } from "@/lib/pads.ts";
import { cn } from "@/lib/utils.ts";
import { Icon } from "./Icon.tsx";
import { MENU_ITEM } from "./RowMenu.tsx";

/* What can be done to lines of a pad, in the menu of a line and in the bar under the pad. */

/** All that is in the menu of a line. */
export function LineMenuItems({ pad, line, lines }: { pad: OpenPad; line: Line; lines: Line[] }) {
  const bot = useBot();
  const goBack = useBackToText(pad);
  const ids = [line.id];
  const hasNested = countOf(lines, ids) > 1;
  const item = {
    type: "button",
    role: "menuitem",
    tabIndex: -1,
    className: cn(MENU_ITEM, "disabled:opacity-50"),
  } as const;
  return (
    <>
      <button {...item} onClick={() => pad.choose(line.id)}>
        <Icon name="decisions" size={18} />
        Select line(s)
      </button>
      <div role="separator" className="border-line my-1 border-t" />
      {hasNested && (
        <button {...item} onClick={() => copyAlone(pad, line)}>
          <Icon name="copy" size={18} />
          Copy line
        </button>
      )}
      {LINE_ACTIONS.map(({ name, icon, words, nested, can, run, isRare }) => {
        const isOn = can(lines, ids);
        return (
          (isOn || !isRare) && (
            <button
              key={name}
              {...item}
              disabled={!isOn}
              onClick={() => {
                run(pad, ids, true);
                // Its line is gone, and the menu with it.
                if (!pad.state().outline.lines.some(({ id }) => id === line.id)) {
                  goBack();
                }
              }}
            >
              <Icon name={icon} size={18} />
              {(hasNested && nested) || words(bot)}
            </button>
          )
        );
      })}
    </>
  );
}

const FRAME = "mx-auto w-full max-w-2xl px-[max(1rem,env(safe-area-inset-left))]";

/** What was just done, for as long as it is said. */
const toldNow = ({ told, outline }: PadState) =>
  told && (!told.lines || told.lines === outline.lines) ? told : null;

function Undo({ pad }: { pad: OpenPad }) {
  const goBack = useBackToText(pad);
  return (
    <button
      type="button"
      className="quiet shrink-0"
      onClick={() => {
        pad.undo();
        if (!pad.state().choice) {
          goBack();
        }
      }}
    >
      Undo
    </button>
  );
}

const SAID_MS = 3000;
const UNDO_MS = 10_000;

/** What was just done, where no bar of selected lines says it. */
export function ToldBar({ pad, state }: { pad: OpenPad; state: PadState }) {
  const { told, choice } = state;
  useEffect(() => {
    if (!told) {
      return undefined;
    }
    const timer = setTimeout(() => pad.untell(told), told.lines ? UNDO_MS : SAID_MS);
    return () => clearTimeout(timer);
  }, [told, pad]);
  const now = choice ? null : toldNow(state);
  return (
    <>
      <p role="status" className="sr-only">
        {now?.words}
      </p>
      {now && (
        <div className="border-control bg-card border-t py-1">
          <div className={cn(FRAME, "min-h-tap flex items-center gap-2")}>
            <p aria-hidden="true" className="text-hint min-w-0 flex-1">
              {now.words}
            </p>
            {now.lines && <Undo pad={pad} />}
          </div>
        </div>
      )}
    </>
  );
}

/** While lines are selected: how many, what can be done with them, and the way back. */
export function SelectBar({
  pad,
  state,
  onBack,
}: {
  pad: OpenPad;
  state: PadState;
  onBack: () => void;
}) {
  const bot = useBot();
  const { choice, moving, outline } = state;
  const { lines } = outline;
  // One that was undone is no longer there.
  const ids = (choice?.ids ?? []).filter((id) => lines.some((line) => line.id === id));
  const going = countOf(lines, ids);
  const told = toldNow(state);
  const more = going > ids.length ? `, ${going} in all` : "";
  const count = ids.length === 0 ? "None selected" : `${ids.length} selected${more}`;
  const isMoving = moving !== null;
  return (
    <div
      role="group"
      aria-label={isMoving ? "Move the selected lines" : "Selected lines"}
      className="border-control bg-card border-t py-1"
      onKeyDown={(event) => {
        if (event.key === "Escape") {
          event.preventDefault();
          event.stopPropagation();
          if (isMoving) {
            pad.endMove(false);
          } else {
            onBack();
          }
        }
      }}
    >
      <div className={cn(FRAME, "flex items-center gap-1")}>
        <p role="status" className="text-hint min-w-0 flex-1">
          {isMoving ? `Moving ${linesWords(going)}` : (told?.words ?? count)}
        </p>
        {isMoving ? (
          <>
            <button type="button" className="quiet" onClick={() => pad.endMove(false)}>
              Cancel
            </button>
            <button type="button" className="pill shrink-0" onClick={() => pad.endMove(true)}>
              <Icon name="move" size={18} />
              Move
            </button>
          </>
        ) : (
          <>
            {told?.lines && <Undo pad={pad} />}
            {!told &&
              LINE_ACTIONS.filter(({ isRare, can }) => isRare && can(lines, ids)).map(
                ({ name, words, short, run }) => (
                  <button
                    key={name}
                    type="button"
                    className="quiet shrink-0"
                    aria-label={words(bot)}
                    onClick={() => run(pad, ids, false)}
                  >
                    {short}
                  </button>
                ),
              )}
            <button type="button" className="quiet shrink-0" onClick={onBack}>
              Done
            </button>
          </>
        )}
      </div>
      {!isMoving && (
        <div
          role="toolbar"
          aria-label="What to do with them"
          className="mx-auto grid w-full max-w-2xl auto-cols-fr grid-flow-col px-[max(0.25rem,env(safe-area-inset-left))]"
        >
          {LINE_ACTIONS.filter(({ isRare }) => !isRare).map(
            ({ name, icon, words, short, can, run }) => {
              const isOn = can(lines, ids);
              return (
                <button
                  key={name}
                  type="button"
                  aria-label={words(bot)}
                  // One that was just pressed keeps the focus when it cannot be pressed again.
                  aria-disabled={!isOn}
                  className="hover:bg-soft rounded-tight text-label min-h-tap flex min-w-0 flex-col items-center justify-center gap-0.5 py-1 font-semibold -outline-offset-3 aria-disabled:cursor-default aria-disabled:opacity-40"
                  onClick={() => isOn && run(pad, ids, false)}
                >
                  <Icon name={icon} size={20} />
                  {short}
                </button>
              );
            },
          )}
        </div>
      )}
    </div>
  );
}

/** Asked once, before more than one line is deleted. */
export function DeleteSheet({ pad, state }: { pad: OpenPad; state: PadState }) {
  const { deleting, outline } = state;
  const goBack = useBackToText(pad);
  const dialog = useRef<HTMLDialogElement>(null);
  const keep = useRef<HTMLButtonElement>(null);
  const id = useId();
  useEffect(() => {
    dialog.current?.showModal();
    keep.current?.focus();
  }, []);
  const ids = deleting ?? [];
  const all = goingWith(outline.lines, ids);
  const along = all.filter((line) => !ids.includes(line.id)).length;
  return (
    <dialog
      ref={dialog}
      role="alertdialog"
      aria-labelledby={`${id}-title`}
      aria-describedby={`${id}-words`}
      onClose={() => pad.endRemove(false)}
      onClick={(event) => event.target === dialog.current && dialog.current.close()}
      // The page's own keys do nothing behind this.
      onKeyDown={(event) => event.stopPropagation()}
      className="border-line bg-card text-ink backdrop:bg-veil motion-safe:animate-sheet md:rounded-card fixed m-0 w-full max-w-none rounded-t-card border p-0 max-md:top-auto max-md:bottom-0 md:m-auto md:w-108"
    >
      <div className="grid gap-3 px-4 pt-4 pb-[calc(1rem+env(safe-area-inset-bottom))]">
        <h2 id={`${id}-title`} className="font-extrabold">
          Delete {linesWords(all.length)}?
        </h2>
        <p id={`${id}-words`}>
          {along > 0 &&
            `${linesWords(along)} under what you selected ${along === 1 ? "goes" : "go"} too. `}
          You can undo it.
        </p>
        <div className="flex flex-wrap gap-2">
          <button
            type="button"
            className="pill border-ink"
            onClick={() => {
              pad.endRemove(true);
              dialog.current?.close();
              goBack();
            }}
          >
            Delete
          </button>
          <button type="button" ref={keep} className="pill" onClick={() => dialog.current?.close()}>
            Keep {all.length === 1 ? "it" : "them"}
          </button>
        </div>
      </div>
    </dialog>
  );
}
