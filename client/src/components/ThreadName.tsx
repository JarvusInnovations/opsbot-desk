import type { ThreadNames, ThreadSummary } from "@opsbot-desk/server/api";
import {
  type CSSProperties,
  type KeyboardEvent,
  useEffect,
  useId,
  useLayoutEffect,
  useRef,
  useState,
} from "react";
import type { Naming } from "@/lib/api.ts";
import { useDesk } from "@/lib/desk-context.ts";
import { offeredIcons } from "@/lib/thread-icon.ts";
import { CodeWords } from "./Code.tsx";
import { Icon } from "./Icon.tsx";

/** The longest title the server takes. */
const LONGEST = 80;

/** The title of a chat in its header. A press makes it a box, in the same place. */
function Title({
  names,
  bot,
  onName,
}: {
  names: ThreadNames;
  bot: string;
  onName: (change: Naming) => Promise<string | null>;
}) {
  const [draft, setDraft] = useState<string | null>(null);
  const [problem, setProblem] = useState<string | null>(null);
  const button = useRef<HTMLButtonElement>(null);
  const box = useRef<HTMLInputElement>(null);
  /** Set when the keyboard ended it, so the focus goes back to where it was. */
  const isBack = useRef(false);
  /** Whether what is in the box can still be saved. It ends with the first save or cancel. */
  const isOpen = useRef(false);
  const hint = useId();
  const isEditing = draft !== null;

  useLayoutEffect(() => {
    if (isEditing) {
      box.current?.select();
    } else if (isBack.current) {
      isBack.current = false;
      button.current?.focus({ preventScroll: true });
    }
  }, [isEditing]);

  const end = () => {
    isOpen.current = false;
    setDraft(null);
    setProblem(null);
  };
  const save = async () => {
    const title = draft?.trim() ?? "";
    // The box loses the focus when it goes, which is no second save.
    if (!isOpen.current) {
      return;
    }
    if (title === names.title || (!title && names.title_by !== "person")) {
      end();
      return;
    }
    isOpen.current = false;
    const wrong = await onName(title ? { title } : { back: ["title"] });
    if (wrong) {
      isOpen.current = true;
      isBack.current = false;
      setProblem(wrong);
    } else {
      end();
    }
  };

  if (!isEditing) {
    return (
      <h2 className="text-lead -ml-2 min-w-0 font-extrabold">
        <button
          type="button"
          ref={button}
          title="Rename"
          className="min-h-tap hover:bg-soft rounded-input inline-flex max-w-full items-center gap-2 px-2 text-left"
          onClick={() => {
            isOpen.current = true;
            setDraft(names.title);
          }}
        >
          <span className="line-clamp-2 [overflow-wrap:anywhere]">
            <CodeWords text={names.title} still />
          </span>
          <Icon name="pencil" size={16} className="text-muted" />
        </button>
      </h2>
    );
  }
  return (
    <form
      className="min-w-0 flex-1"
      onSubmit={(event) => {
        event.preventDefault();
        isBack.current = true;
        void save();
      }}
    >
      <input
        ref={box}
        // It took the place of what was pressed.
        // oxlint-disable-next-line jsx-a11y/no-autofocus
        autoFocus
        value={draft}
        aria-label="Title of this thread"
        aria-describedby={hint}
        aria-invalid={problem !== null}
        maxLength={Math.max(LONGEST, names.title.length)}
        autoComplete="off"
        enterKeyHint="done"
        className="min-h-tap border-control bg-page rounded-input text-lead -mx-2 w-full border px-2 font-extrabold"
        onChange={(event) => setDraft(event.target.value)}
        onKeyDown={(event) => {
          if (event.key === "Escape") {
            // The page would leave the chat.
            event.stopPropagation();
            isBack.current = true;
            end();
          }
        }}
        onBlur={({ currentTarget }) => {
          // Another window in front of this one takes the focus too, and ends nothing.
          if (document.activeElement !== currentTarget) {
            void save();
          }
        }}
      />
      <p id={hint} className="text-hint text-muted pt-1.5 empty:hidden">
        {problem && (
          <span role="alert" className="text-ink">
            {problem}{" "}
          </span>
        )}
        {names.title_by === "person" && `Set by you. Empty it to let ${bot} name this thread.`}
      </p>
    </form>
  );
}

/** Over the page: from the bottom on a phone, under the icon where there is more room. */
function IconPicker({
  names,
  offered,
  at,
  bot,
  onName,
  onClose,
}: {
  names: ThreadNames;
  offered: string[];
  /** The lower left corner of the icon. */
  at: { x: number; y: number };
  bot: string;
  onName: (change: Naming) => Promise<string | null>;
  onClose: () => void;
}) {
  const dialog = useRef<HTMLDialogElement>(null);
  const [typed, setTyped] = useState("");
  const [problem, setProblem] = useState<string | null>(null);
  const hint = useId();
  const isMine = names.icon_by === "person";

  useEffect(() => {
    dialog.current?.showModal();
  }, []);

  const choose = async (change: Naming) => {
    const wrong = await onName(change);
    setProblem(wrong);
    if (!wrong) {
      dialog.current?.close();
    }
  };
  return (
    <dialog
      ref={dialog}
      aria-label="Icon of this thread"
      style={{ "--at-x": `${at.x}px`, "--at-y": `${at.y}px` } as CSSProperties}
      onClose={onClose}
      onClick={(event) => event.target === dialog.current && dialog.current.close()}
      // The page's own keys do nothing behind this.
      onKeyDown={(event: KeyboardEvent) => event.stopPropagation()}
      className="border-line bg-card text-ink backdrop:bg-veil motion-safe:animate-sheet md:rounded-card fixed m-0 w-full max-w-none rounded-t-card border p-0 max-md:top-auto max-md:bottom-0 md:top-(--at-y) md:left-(--at-x) md:w-98"
    >
      <div className="grid gap-3 px-4 pt-2 pb-[calc(1rem+env(safe-area-inset-bottom))]">
        <header className="-mr-2 flex items-center justify-between gap-2">
          <h2 className="font-extrabold">Icon</h2>
          {isMine && <p className="text-hint text-muted flex-1">Set by you</p>}
          <button
            type="button"
            className="icon-button"
            aria-label="Close icons"
            onClick={() => dialog.current?.close()}
          >
            <Icon name="close" />
          </button>
        </header>
        <form
          className="flex gap-2"
          onSubmit={(event) => {
            event.preventDefault();
            void choose({ icon: typed });
          }}
        >
          <input
            value={typed}
            placeholder="Any one emoji"
            aria-label="An emoji of your own"
            aria-describedby={hint}
            aria-invalid={problem !== null}
            autoComplete="off"
            enterKeyHint="done"
            className="min-h-tap border-control bg-page rounded-input placeholder:text-muted min-w-0 flex-1 border px-3 placeholder:opacity-100"
            onChange={(event) => {
              setTyped(event.target.value);
              setProblem(null);
            }}
          />
          <button type="submit" className="pill" disabled={!typed.trim()}>
            Use it
          </button>
        </form>
        <p id={hint} role="alert" className="text-hint empty:hidden">
          {problem}
        </p>
        <ul aria-label="Suggestions" className="-mx-1 grid grid-cols-8">
          {offered.map((icon) => (
            <li key={icon}>
              <button
                type="button"
                aria-pressed={icon === names.icon}
                className="emoji hover:bg-soft aria-pressed:bg-soft rounded-input min-h-tap w-full text-[1.5rem]"
                onClick={() => void choose({ icon })}
              >
                {icon}
              </button>
            </li>
          ))}
        </ul>
        <div className="flex flex-wrap items-center gap-2">
          <button
            type="button"
            className="pill"
            aria-pressed={isMine && names.icon === null}
            onClick={() => void choose({ icon: null })}
          >
            No icon
          </button>
          {isMine && (
            <button type="button" className="quiet" onClick={() => void choose({ back: ["icon"] })}>
              Let {bot} choose
            </button>
          )}
        </div>
      </div>
    </dialog>
  );
}

/** What a chat is called, in its header, where the person changes it. */
export function ThreadName({
  id,
  names,
  threads,
  bot,
}: {
  id: string;
  names: ThreadNames;
  /** Those in the list, for what to offer. */
  threads: ThreadSummary[];
  bot: string;
}) {
  const desk = useDesk();
  const [at, setAt] = useState<{ x: number; y: number } | null>(null);
  const onName = (change: Naming) => desk.name(id, change);
  return (
    <div className="flex w-full items-start gap-3">
      <button
        type="button"
        aria-label={names.icon ? `Icon: ${names.icon}. Change it` : "Choose an icon"}
        aria-haspopup="dialog"
        className="icon-button text-muted -ml-2"
        onClick={({ currentTarget }) => {
          const { left, bottom } = currentTarget.getBoundingClientRect();
          setAt({ x: left, y: bottom + 4 });
        }}
      >
        {names.icon ? (
          <span className="emoji text-ink text-[1.5rem]">{names.icon}</span>
        ) : (
          <Icon name="face" size={22} />
        )}
      </button>
      <Title names={names} bot={bot} onName={onName} />
      {at && (
        <IconPicker
          names={names}
          offered={offeredIcons(id, threads)}
          at={at}
          bot={bot}
          onName={onName}
          onClose={() => setAt(null)}
        />
      )}
    </div>
  );
}
