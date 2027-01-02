import {
  type ChangeEvent,
  type KeyboardEvent,
  memo,
  useEffect,
  useId,
  useLayoutEffect,
  useRef,
  useState,
} from "react";
import { Link } from "react-router";
import { LAST, columnAtEdge, placeInRow } from "@/lib/caret.ts";
import { goingWith, stepTo, stretch, toggleChoice } from "@/lib/choose.ts";
import {
  KIND_WORDS,
  type Line,
  type Outline,
  addressesIn,
  backspace,
  beside,
  cycle,
  deleteForward,
  enter,
  indent,
  marksOf,
  move,
  outdent,
  paste,
  piecesOf,
  toggle,
} from "@/lib/outline.ts";
import type { OpenPad, PadState } from "@/lib/pads.ts";
import { cn } from "@/lib/utils.ts";
import { Icon } from "./Icon.tsx";
import { LineMenuItems } from "./PadActions.tsx";
import { DropLine } from "./PadMove.tsx";
import { RowMenu } from "./RowMenu.tsx";

const hostOf = (href: string) => {
  const { protocol, host, pathname } = new URL(href);
  return protocol === "mailto:" ? pathname : host;
};

/** What the Desk or the bot put at the end of a line. */
export function MarkTags({ marks, isReachable }: { marks: string; isReachable: boolean }) {
  return marksOf(marks).map(({ words, path }, i) => {
    const look =
      "border-line text-label text-muted inline-flex shrink-0 items-center rounded-full border px-2 font-semibold";
    return path ? (
      <Link
        // They are in the order of the text, which alone tells two of them apart.
        // oxlint-disable-next-line react/no-array-index-key
        key={i}
        to={path}
        tabIndex={isReachable ? undefined : -1}
        aria-label="Sent: open the thread"
        className={cn(look, "hover:border-ink hover:text-ink")}
      >
        {words}
      </Link>
    ) : (
      // oxlint-disable-next-line react/no-array-index-key
      <span key={i} className={look}>
        {words}
      </span>
    );
  });
}

const open = (href: string) => window.open(href, "_blank", "noopener,noreferrer");

/** The one font and the one way to break, for the text box and for the copy under it. */
const TEXT =
  "col-start-1 row-start-1 min-w-0 whitespace-pre-wrap [overflow-wrap:anywhere] [word-break:normal]";

/** How a line stands while lines are selected. `along`: it goes with one it is under. */
type Chosen = "on" | "along" | "off";

/** The whole of a line as a box to select it. */
function ChooseBox({
  line: { id, depth, kind, text },
  number,
  chosen,
  isActive,
  isMoving,
  pad,
}: {
  line: Line;
  number: number;
  chosen: Chosen;
  isActive: boolean;
  /** Where they go is what is asked now, and not which. */
  isMoving: boolean;
  pad: OpenPad;
}) {
  const where = `line ${number}, level ${depth + 1}, ${KIND_WORDS[kind]}`;
  return (
    <button
      type="button"
      role="checkbox"
      data-choose={id}
      disabled={isMoving}
      aria-checked={chosen === "on"}
      aria-label={`Select ${where}${chosen === "along" ? ", goes along" : ""}: ${text || "empty line"}`}
      tabIndex={isActive ? 0 : -1}
      onClick={() => pad.choose((lines, choice) => toggleChoice(lines, choice, id))}
      className="rounded-tight absolute inset-0 flex items-center justify-end pr-2 -outline-offset-3"
    >
      <span
        className={cn(
          "grid size-5 place-items-center rounded-full border-[1.5px]",
          chosen === "on" && "bg-ink border-ink text-page",
          chosen === "along" && "border-ink text-ink border-dashed",
          chosen === "off" && "border-control bg-card",
        )}
      >
        {chosen !== "off" && <Icon name="check" size={14} />}
      </span>
    </button>
  );
}

const Row = memo(function Row({
  line,
  number,
  isActive,
  isReading,
  isLit,
  chosen,
  isMoving,
  all,
  canUse,
  pad,
}: {
  line: Line;
  /** From 1. */
  number: number;
  /** Whether the cursor is in it. Only its controls are in the order of the Tab key. */
  isActive: boolean;
  isReading: boolean;
  isLit: boolean;
  /** Null while it is typed in and not selected from. */
  chosen: Chosen | null;
  isMoving: boolean;
  /** Every line of the pad, where this one has its menu. Without it, a change elsewhere is none here. */
  all: Line[] | null;
  /** Whether a pad may be changed at all from here, by a tap on a box. */
  canUse: boolean;
  pad: OpenPad;
}) {
  const { id, depth, kind, text, marks } = line;
  const isTodo = kind !== "bullet";
  const addresses = addressesIn(text);
  const said = text || "empty line";
  return (
    <li
      aria-level={depth + 1}
      data-row={id}
      className={cn(
        "rounded-tight relative flex min-h-8 scroll-my-2 items-start pointer-coarse:min-h-11",
        !isReading && !chosen && "focus-within:bg-soft",
        chosen && chosen !== "off" && "bg-soft",
        isLit && "outline-ink motion-safe:animate-lit outline-3",
      )}
      style={{ paddingLeft: `min(calc(var(--level) * ${depth}), 45%)` }}
    >
      {depth > 0 && (
        <span
          aria-hidden="true"
          className="absolute inset-y-0 left-[0.85rem]"
          style={{
            width: `min(calc(var(--level) * ${depth}), 45%)`,
            backgroundImage:
              "repeating-linear-gradient(to right, var(--color-line) 0 1px, transparent 1px var(--level))",
          }}
        />
      )}
      {isTodo ? (
        <button
          type="button"
          role="checkbox"
          aria-checked={kind === "done"}
          aria-label={`Done: ${said}`}
          disabled={!canUse}
          tabIndex={isActive && !isReading && !chosen ? undefined : -1}
          // The line that is typed in keeps the focus, and on a phone its keyboard.
          onPointerDown={(event) => event.preventDefault()}
          onMouseDown={(event) => event.preventDefault()}
          onClick={() => pad.edit((outline) => toggle(outline, id))}
          className="relative grid h-8 w-7 shrink-0 place-items-center after:absolute after:-inset-x-2 after:inset-y-0 pointer-coarse:h-11"
        >
          <span
            className={cn(
              "border-control grid size-[1.1rem] place-items-center rounded-[0.25rem] border-[1.5px]",
              kind === "done" ? "bg-muted border-muted text-card" : "bg-card",
            )}
          >
            {kind === "done" && <Icon name="check" size={13} />}
          </span>
        </button>
      ) : (
        <span
          aria-hidden="true"
          className="grid h-8 w-7 shrink-0 place-items-center pointer-coarse:h-11"
        >
          <span className="bg-muted size-1.5 rounded-full" />
        </span>
      )}
      <div className="flex min-w-0 flex-1 flex-wrap items-center gap-x-2">
        <div className="grid min-w-[min(10rem,100%)] flex-1 grid-cols-[minmax(0,1fr)] py-[0.2rem] pointer-coarse:py-[0.6rem]">
          {isReading || chosen ? (
            <span
              className={cn(
                TEXT,
                "block min-h-[1lh]",
                kind === "done" && "text-muted decoration-control line-through",
              )}
            >
              {piecesOf(text).map(({ from, text: words, href }) =>
                href && !chosen ? (
                  <a
                    key={from}
                    href={href}
                    target="_blank"
                    rel="noopener noreferrer"
                    className="decoration-control hover:decoration-ink underline underline-offset-[0.2em]"
                  >
                    {words}
                  </a>
                ) : (
                  words
                ),
              )}
            </span>
          ) : (
            <>
              <span
                aria-hidden="true"
                data-copy={id}
                className={cn(
                  TEXT,
                  "pad-copy decoration-control pointer-events-none block text-transparent select-none",
                  kind === "done" && "line-through",
                )}
              >
                {piecesOf(text).map(({ from, text: words, href }) =>
                  href ? (
                    <span
                      key={from}
                      className="decoration-control underline underline-offset-[0.2em]"
                    >
                      {words}
                    </span>
                  ) : (
                    words
                  ),
                )}
                {LAST}
              </span>
              <textarea
                id={`pad-line-${id}`}
                data-line={id}
                rows={1}
                value={text}
                tabIndex={isActive ? 0 : -1}
                aria-label={`Line ${number}, level ${depth + 1}, ${KIND_WORDS[kind]}`}
                autoComplete="off"
                autoCapitalize="sentences"
                enterKeyHint="enter"
                spellCheck
                className={cn(
                  TEXT,
                  "block h-full resize-none overflow-hidden bg-transparent outline-none",
                  kind === "done" && "text-muted",
                )}
                onChange={() => {
                  // The list hears it, for all its lines.
                }}
              />
            </>
          )}
        </div>
        {(addresses.length > 0 || marks) && (
          <span className="flex min-w-0 flex-wrap items-center gap-x-1.5 pr-1">
            {!isReading &&
              !chosen &&
              addresses.map(({ href, from }) => (
                <a
                  key={from}
                  href={href}
                  target="_blank"
                  rel="noopener noreferrer"
                  tabIndex={isActive ? undefined : -1}
                  title={href}
                  aria-label={`Open ${hostOf(href)} in a new tab`}
                  className="text-muted hover:text-ink hover:bg-page grid h-8 w-8 place-items-center rounded-full pointer-coarse:size-11"
                >
                  <Icon name="out" size={16} />
                </a>
              ))}
            <MarkTags marks={marks} isReachable={(isActive || isReading) && !chosen} />
          </span>
        )}
      </div>
      {chosen && (
        <ChooseBox
          line={line}
          number={number}
          chosen={chosen}
          isActive={isActive}
          isMoving={isMoving}
          pad={pad}
        />
      )}
      {all ? (
        <RowMenu label={`More for line ${number}`} className="h-8 w-9 pointer-coarse:h-11">
          <LineMenuItems pad={pad} line={line} lines={all} />
        </RowMenu>
      ) : (
        // The same room without it, so the text does not wrap anew when its line is tapped.
        !isReading && <span aria-hidden="true" className="w-9 shrink-0" />
      )}
    </li>
  );
});

const boxOf = (target: EventTarget | null) =>
  target instanceof HTMLTextAreaElement && target.dataset.line ? target : null;

const copyOf = (list: HTMLElement | null, id: number) =>
  list?.querySelector(`[data-copy="${id}"]`) ?? null;

const cursorOf = (box: HTMLTextAreaElement) => ({
  line: Number(box.dataset.line),
  from: box.selectionStart,
  to: box.selectionEnd,
});

/** What a key did, for someone who does not see it. */
function saidOf(before: Outline, after: Outline): string {
  const one = before.lines.find(({ id }) => id === after.cursor?.line);
  const at = after.lines.findIndex(({ id }) => id === after.cursor?.line);
  const now = after.lines[at];
  if (!one || !now) {
    return "";
  }
  if (one.depth !== now.depth) {
    const level = `Level ${now.depth + 1}`;
    return one.kind === now.kind ? level : `${level}, ${KIND_WORDS[now.kind]}`;
  }
  if (one.kind !== now.kind) {
    return KIND_WORDS[now.kind];
  }
  return before.lines.indexOf(one) === at ? "" : `Line ${at + 1}`;
}

/**
 * The outline of a pad, for a day or for an event: one text box for each line, and no formatting. All
 * keys are heard here, and what each does to the lines is in lib/outline.ts.
 */
export function PadEditor({
  pad,
  state,
  lit = null,
  onTyping,
  onEscape,
}: {
  pad: OpenPad;
  state: PadState;
  /** The number of a line to mark. */
  lit?: number | null;
  /** Whether the focus is in a line. */
  onTyping: (isTyping: boolean) => void;
  /** The way out for the keyboard, since Tab moves lines. */
  onEscape: () => void;
}) {
  const { outline, placed, called, reading, choice, moving } = state;
  const { lines, cursor } = outline;
  const isReading = reading !== null;
  const list = useRef<HTMLUListElement>(null);
  const hint = useId();
  /** Whether a line has the focus. It stays so when the line itself was taken away. */
  const isIn = useRef(false);
  const was = useRef({ placed: 0, called: 0 });
  /** The column that Up and Down keep to, past lines that are shorter. */
  const column = useRef<number | null>(null);
  const [said, setSaid] = useState("");

  useLayoutEffect(() => {
    const isCalled = was.current.called !== called;
    const isPlaced = was.current.placed !== placed;
    was.current = { placed, called };
    const { cursor: now } = pad.state().outline;
    if (isReading || !now || !(isCalled || (isPlaced && isIn.current))) {
      return;
    }
    const box = list.current?.querySelector<HTMLTextAreaElement>(`#pad-line-${now.line}`);
    box?.focus({ preventScroll: true });
    box?.setSelectionRange(now.from, now.to);
    box?.closest("li")?.scrollIntoView({ block: "nearest" });
  }, [placed, called, isReading, pad]);

  // While lines are selected the keyboard is in the one it has come to, and while they are moved in the
  // line that says where to.
  const isMoving = moving !== null;
  const choosing = choice?.at ?? null;
  useLayoutEffect(() => {
    const box =
      choosing !== null &&
      !isMoving &&
      list.current?.querySelector<HTMLElement>(`[data-choose="${choosing}"]`);
    // The line that was typed in is gone, and no event says so.
    if (choosing !== null && isIn.current) {
      isIn.current = false;
      onTyping(false);
    }
    if (box) {
      box.focus({ preventScroll: true });
      box.closest("li")?.scrollIntoView({ block: "nearest" });
    }
  }, [choosing, isMoving, onTyping]);

  const change = (key: (outline: Outline) => Outline): void => {
    const before = pad.state().outline;
    pad.edit(key);
    const after = pad.state().outline;
    if (after !== before) {
      setSaid(saidOf(before, after));
    }
  };

  // What comes with no key that can be read: a phone's keyboard, and the browser's own undo.
  useEffect(() => {
    const box = list.current;
    const onBefore = (event: InputEvent) => {
      const line = boxOf(event.target);
      if (!line || event.isComposing) {
        return;
      }
      const keys: Record<string, () => void> = {
        historyUndo: () => pad.undo(),
        historyRedo: () => pad.redo(),
        insertLineBreak: () => pad.edit(enter),
        insertParagraph: () => pad.edit(enter),
      };
      if (line.selectionStart === 0 && line.selectionEnd === 0) {
        keys.deleteContentBackward = () => pad.edit(backspace);
      }
      const does = keys[event.inputType];
      if (does) {
        event.preventDefault();
        pad.put(cursorOf(line));
        does();
      }
    };
    box?.addEventListener("beforeinput", onBefore);
    return () => box?.removeEventListener("beforeinput", onBefore);
  }, [pad]);

  /** Up or Down out of a line, to the same column of the one beside it. */
  const cross = (box: HTMLTextAreaElement, step: -1 | 1): boolean => {
    const now = pad.state().outline;
    const copy = copyOf(list.current, Number(box.dataset.line));
    const at = copy && columnAtEdge(copy, box.selectionEnd, box.value.length, step);
    if (at == null) {
      return false;
    }
    const to = beside(now, step);
    const other = to && copyOf(list.current, to.id);
    if (!to || !other) {
      return false;
    }
    column.current ??= at;
    const { length } = to.text;
    const place = placeInRow(other, length, column.current, step < 0 ? "last" : "first");
    pad.goTo({ line: to.id, from: place, to: place });
    return true;
  };

  /** Returns whether there was something to send. */
  const ask = () => {
    if (!pad.ask()) {
      setSaid("There is nothing in this line to send.");
    }
  };

  const onChooseKey = (event: KeyboardEvent<HTMLUListElement>) => {
    const { key, shiftKey, altKey } = event;
    if (event.ctrlKey || event.metaKey) {
      const letter = altKey ? "" : key.toLowerCase();
      if (letter === "z" || (letter === "y" && event.ctrlKey)) {
        event.preventDefault();
        event.stopPropagation();
        if (letter === "y" || shiftKey) {
          pad.redo();
        } else {
          pad.undo();
        }
      }
      return;
    }
    const step = { ArrowDown: 1, ArrowUp: -1 }[key] as 1 | -1 | undefined;
    const does =
      step && !altKey
        ? () => pad.choose((all, now) => (shiftKey ? stretch : stepTo)(all, now, step))
        : key === "Enter"
          ? ask
          : key === "Escape"
            ? () => {
                const at = lines.find(({ id }) => id === choosing);
                pad.choose(null);
                pad.goTo(at && { line: at.id, from: at.text.length, to: at.text.length });
              }
            : null;
    if (does) {
      event.preventDefault();
      event.stopPropagation();
      does();
    }
  };

  const onKeyDown = (event: KeyboardEvent<HTMLUListElement>) => {
    if (choice) {
      onChooseKey(event);
      return;
    }
    const box = boxOf(event.target);
    // A phone's keyboard gives its keys the code 229 and says in the text what they did.
    if (!box || event.nativeEvent.isComposing || event.keyCode === 229) {
      return;
    }
    const { key, altKey, shiftKey } = event;
    const isMod = event.ctrlKey || event.metaKey;
    const isPlain = !isMod && !altKey && !shiftKey;
    const { selectionStart: from, selectionEnd: to, value } = box;
    pad.put(cursorOf(box));
    const isVertical = isPlain && (key === "ArrowUp" || key === "ArrowDown");
    if (!isVertical) {
      column.current = null;
    }
    const isAlone = from === to;
    /** The end of what is selected that moves. */
    const edge = box.selectionDirection === "backward" ? from : to;
    const does = ((): (() => void) | null => {
      if (key === "Enter" && isMod && shiftKey) {
        return () => !event.repeat && ask();
      }
      if (shiftKey && !isMod && !altKey) {
        // Within the text it selects letters, as everywhere.
        const isOut =
          (key === "ArrowDown" && edge === value.length) || (key === "ArrowUp" && edge === 0);
        if (isOut) {
          return () => pad.choose(Number(box.dataset.line));
        }
      }
      if (key === "Enter") {
        // Held down it would go round and round.
        return isMod ? () => !event.repeat && change(cycle) : () => change(enter);
      }
      if (key === "Tab" && !isMod && !altKey) {
        return () => change(shiftKey ? outdent : indent);
      }
      if (altKey && !isMod && !shiftKey && (key === "ArrowUp" || key === "ArrowDown")) {
        return () => change((now) => move(now, key === "ArrowUp" ? -1 : 1));
      }
      if (key === "Backspace" && isAlone && from === 0) {
        return () => change(backspace);
      }
      if (key === "Delete" && isAlone && from === value.length) {
        return () => change(deleteForward);
      }
      if (isMod && !altKey && key.toLowerCase() === "z") {
        return () => (shiftKey ? pad.redo() : pad.undo());
      }
      if (event.ctrlKey && !altKey && !shiftKey && key.toLowerCase() === "y") {
        return () => pad.redo();
      }
      if (isMod && !altKey && !shiftKey && key.toLowerCase() === "s") {
        return () => void pad.save();
      }
      if (isPlain && isAlone) {
        const before = key === "ArrowLeft" && from === 0 && beside(pad.state().outline, -1);
        if (before) {
          const end = before.text.length;
          return () => pad.goTo({ line: before.id, from: end, to: end });
        }
        const after = key === "ArrowRight" && from === value.length;
        const next = after && beside(pad.state().outline, 1);
        if (next) {
          return () => pad.goTo({ line: next.id, from: 0, to: 0 });
        }
      }
      return key === "Escape" ? onEscape : null;
    })();
    if (does) {
      event.preventDefault();
      event.stopPropagation();
      does();
    } else if (isVertical && cross(box, key === "ArrowUp" ? -1 : 1)) {
      event.preventDefault();
    }
  };

  const take = (box: HTMLTextAreaElement, isComposing: boolean) => {
    column.current = null;
    pad.type(Number(box.dataset.line), box.value, box.selectionStart, isComposing);
  };
  const going = new Set(choice ? goingWith(lines, choice.ids).map(({ id }) => id) : []);
  const wanted = choosing ?? cursor?.line;
  const active = lines.some(({ id }) => id === wanted) ? wanted : lines[0]?.id;
  return (
    <>
      <div className="relative -mx-2 [--level:0.95rem] md:[--level:1.6rem]">
        <ul
          ref={list}
          aria-label="Outline"
          aria-describedby={isReading ? undefined : hint}
          className="px-2"
          onKeyDown={onKeyDown}
          onChange={(event: ChangeEvent<HTMLUListElement>) => {
            const box = boxOf(event.target);
            const { nativeEvent } = event;
            if (box) {
              take(box, nativeEvent instanceof InputEvent && nativeEvent.isComposing);
            }
          }}
          onCompositionEnd={(event) => {
            const box = boxOf(event.target);
            if (box) {
              take(box, false);
            }
          }}
          onPaste={(event) => {
            const box = boxOf(event.target);
            const text = event.clipboardData.getData("text/plain");
            if (!box || !text) {
              return;
            }
            pad.put(cursorOf(box));
            // Plain words for one line are the browser's to put in.
            if (pad.edit((now) => paste(now, text)) || !text.trim()) {
              event.preventDefault();
            }
          }}
          onSelect={(event) => {
            const box = boxOf(event.target);
            // With a key that goes down it comes after what the key did, and would take that back.
            const isLate = event.nativeEvent.type === "keydown";
            if (box && box === document.activeElement && !isLate) {
              pad.put(cursorOf(box));
            }
          }}
          onPointerDown={() => {
            column.current = null;
          }}
          onClick={(event) => {
            const box = boxOf(event.target);
            if (box && (event.ctrlKey || event.metaKey)) {
              const at = box.selectionStart;
              const address = addressesIn(box.value).find(({ from, to }) => from <= at && at <= to);
              if (address) {
                event.preventDefault();
                open(address.href);
              }
            }
          }}
          onFocus={(event) => {
            const box = boxOf(event.target);
            if (box) {
              isIn.current = true;
              pad.put(cursorOf(box));
              onTyping(true);
            }
          }}
          onBlur={(event) => {
            if (boxOf(event.target) && !boxOf(event.relatedTarget)) {
              isIn.current = false;
              onTyping(false);
            }
          }}
        >
          {lines.map((line, i) => (
            <Row
              key={line.id}
              line={line}
              number={i + 1}
              isActive={line.id === active}
              isReading={isReading}
              isLit={lit === i + 1}
              chosen={
                choice &&
                (choice.ids.includes(line.id) ? "on" : going.has(line.id) ? "along" : "off")
              }
              isMoving={isMoving}
              all={line.id === active && !isReading && !choice ? lines : null}
              canUse={!isReading && !choice}
              pad={pad}
            />
          ))}
        </ul>
        {moving && choice && (
          <DropLine pad={pad} lines={lines} ids={choice.ids} aimed={moving.to} list={list} />
        )}
      </div>
      {!isReading && (
        <p id={hint} className="sr-only">
          {choice
            ? "Up and Down go from line to line. Space selects one, and Shift with Up or Down selects on from there. What can be done with them is in the bar after the outline. Enter sends them. Escape goes back."
            : "Tab and Shift Tab change the level of a line. Control or Command with Enter makes it a bullet, an open todo or a done one, and with Shift as well sends it to the bot. Alt with Up or Down moves it. Shift with Up or Down, from the end or the start of a line, selects lines. Escape leaves the outline."}
        </p>
      )}
      <p role="status" className="sr-only">
        {said}
      </p>
    </>
  );
}
