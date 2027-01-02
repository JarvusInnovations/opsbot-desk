import {
  type KeyboardEvent,
  type MouseEvent,
  type ReactNode,
  type RefObject,
  useCallback,
  useEffect,
  useId,
  useLayoutEffect,
  useMemo,
  useRef,
  useState,
} from "react";
import { Link, type RouteObject, useLocation, useNavigate } from "react-router";
import { dayPath, nearWords, padPath, shortDay, todayIn } from "@/lib/days.ts";
import { useDeskState } from "@/lib/desk-context.ts";
import { age, count } from "@/lib/format.ts";
import { type GroupName, type Part, type Places, type Row, rank } from "@/lib/jump.ts";
import { withoutMarks } from "@/lib/outline.ts";
import { useCoarsePointer } from "@/lib/pointer.ts";
import { QuickJumpContext, useJumpKeys, useOpenTodos, useTitles } from "@/lib/quick-jump.ts";
import { type IconName, screensIn, searchPath } from "@/lib/screens.ts";
import { cn } from "@/lib/utils.ts";
import { noteVisit, readVisits } from "@/lib/visits.ts";
import { ArchivedMark } from "./Archive.tsx";
import { Icon } from "./Icon.tsx";

const NAMES: Record<GroupName, string> = {
  visited: "Recently visited",
  chats: "Threads",
  close: "Close matches",
  archived: "Archived",
  days: "Days",
  screens: "Screens",
  todos: "Open todos",
};

/** How many of a group are shown, and how many more each time. */
const SHOWN = 5;
const MORE = 20;
/** The row that is always last. */
const SEARCH = "search";
const moreKey = (name: GroupName) => `more ${name}`;

/** The name of a row on the page, which has no spaces in it. */
const domId = (id: string, key: string) => `${id}-${key.replaceAll(" ", "-")}`;

/** What the keys move through: what leads somewhere, and what shows more of a group. */
type Stop = { key: string; path: string; isChat: boolean } | { key: string; group: GroupName };

const hintOf = (row: Row, today: string, now: number): string | null => {
  switch (row.kind) {
    case "chat":
      return age(row.at, now);
    case "day":
      return row.near;
    case "todo":
      return nearWords(row.day, today) ?? shortDay(row.day, today);
    default:
      return null;
  }
};

function Sign({ row }: { row: Row }) {
  if (row.kind === "chat" && row.icon) {
    return (
      <span aria-hidden="true" className="emoji w-5 text-[1.1rem]">
        {row.icon}
      </span>
    );
  }
  const name: IconName =
    row.kind === "screen"
      ? (row.icon as IconName)
      : row.kind === "todo"
        ? "task"
        : row.kind === "day"
          ? "day"
          : "chat";
  return <Icon name={name} className="text-muted" />;
}

const Words = ({ parts }: { parts: Part[] }) =>
  parts.map((part, i) =>
    part.hit ? (
      // The pieces of a title have no other name than their place.
      // oxlint-disable-next-line react/no-array-index-key
      <mark key={i} className="text-ink bg-transparent font-extrabold underline">
        {part.text}
      </mark>
    ) : (
      part.text
    ),
  );

const LOOK =
  "min-h-tap grid grid-cols-[1.25rem_minmax(0,1fr)_auto] items-center gap-x-3 px-4 py-1.5 text-left aria-selected:bg-soft aria-selected:shadow-[inset_3px_0_var(--color-ink)]";

function Palette({
  dialog,
  places,
  today,
  now,
  searchFor,
  onGo,
  onClose,
}: {
  dialog: RefObject<HTMLDialogElement | null>;
  places: Places;
  today: string;
  now: number;
  /** Where the search is with these words. */
  searchFor: (words: string) => string;
  onGo: (path: string, isChat: boolean) => void;
  onClose: () => void;
}) {
  const id = useId();
  const input = useRef<HTMLInputElement>(null);
  const scroller = useRef<HTMLDivElement>(null);
  const [typed, setTyped] = useState("");
  /** Where the person moved to. Null: the first row, whatever that is by now. */
  const [chosen, setChosen] = useState<string | null>(null);
  const [limits, setLimits] = useState<Partial<Record<GroupName, number>>>({});

  useLayoutEffect(() => {
    dialog.current?.showModal();
    // In the same turn as the tap, or a phone does not put its keyboard up.
    input.current?.focus();
  }, [dialog]);

  const words = typed.trim();
  const groups = useMemo(() => rank(typed, places), [typed, places]);
  const shown = groups.map(({ name, rows }) => {
    const limit = limits[name] ?? SHOWN;
    // A row that says "1 more" would take the place of that one.
    const isWhole = rows.length <= limit + 1;
    return {
      name,
      rows: isWhole ? rows : rows.slice(0, limit),
      rest: isWhole ? 0 : rows.length - limit,
    };
  });
  const stops: Stop[] = [
    ...shown.flatMap(({ name, rows, rest }): Stop[] => [
      ...rows.map(({ key, path, kind }) => ({ key, path, isChat: kind === "chat" })),
      ...(rest > 0 ? [{ key: moreKey(name), group: name }] : []),
    ]),
    { key: SEARCH, path: searchFor(words), isChat: false },
  ];
  const at = Math.max(
    0,
    stops.findIndex(({ key }) => key === chosen),
  );
  const active = stops[at]?.key ?? SEARCH;
  const total = groups.reduce((sum, { rows }) => sum + rows.length, 0);
  const idOf = (key: string) => domId(id, key);
  const activeId = idOf(active);

  // Only the list scrolls, and only as far as it has to.
  useLayoutEffect(() => {
    const box = scroller.current;
    const row = document.querySelector(`#${CSS.escape(activeId)}`);
    if (!box || !row) {
      return;
    }
    if (at === 0) {
      // With the name of its group.
      box.scrollTop = 0;
      return;
    }
    if (!box.contains(row)) {
      return;
    }
    const { top, bottom } = row.getBoundingClientRect();
    const edges = box.getBoundingClientRect();
    if (top < edges.top) {
      box.scrollTop -= edges.top - top;
    } else if (bottom > edges.bottom) {
      box.scrollTop += bottom - edges.bottom;
    }
  }, [scroller, activeId, at]);

  const showMore = (group: GroupName) => {
    const limit = limits[group] ?? SHOWN;
    // On to the first of those that were not there, so the keys go on from where they are.
    setChosen(groups.find(({ name }) => name === group)?.rows[limit]?.key ?? null);
    setLimits({ ...limits, [group]: limit + MORE });
  };
  const take = (stop: Stop | undefined, isApart: boolean) => {
    if (!stop) {
      return;
    }
    if ("group" in stop) {
      showMore(stop.group);
    } else if (isApart) {
      window.open(stop.path, "_blank", "noopener");
    } else {
      onGo(stop.path, stop.isChat);
    }
  };
  const onKeyDown = (event: KeyboardEvent) => {
    // The screen below has keys of its own.
    event.stopPropagation();
    if (event.nativeEvent.isComposing || event.target !== input.current) {
      return;
    }
    const step = event.key === "ArrowDown" ? 1 : event.key === "ArrowUp" ? -1 : 0;
    if (step && !event.altKey && !event.metaKey && !event.ctrlKey && !event.shiftKey) {
      event.preventDefault();
      setChosen(stops[(at + step + stops.length) % stops.length]?.key ?? null);
    } else if (event.key === "Enter") {
      event.preventDefault();
      if (!event.repeat) {
        take(stops[at], event.ctrlKey || event.metaKey);
      }
    }
  };
  /** A plain press goes there as Enter does. With a key held the browser does what it does with a link. */
  const onPress = (event: MouseEvent, stop: Stop) => {
    if (!(event.metaKey || event.ctrlKey || event.shiftKey || event.altKey)) {
      event.preventDefault();
      take(stop, false);
    }
  };
  const optionFor = (key: string) => ({
    id: idOf(key),
    role: "option",
    "aria-selected": key === active,
    tabIndex: -1,
    draggable: false,
    // Not when it comes under a pointer that stands still, because the list moved.
    onPointerMove: () => key !== active && setChosen(key),
  });

  return (
    <dialog
      ref={dialog}
      aria-label="Quick jump"
      onClose={onClose}
      onKeyDown={onKeyDown}
      onClick={(event) => event.target === dialog.current && onClose()}
      // The box keeps the focus, and a phone its keyboard, whatever is pressed.
      onMouseDown={(event) => event.target !== input.current && event.preventDefault()}
      className="border-line bg-card text-ink backdrop:bg-veil md:motion-safe:animate-sheet md:rounded-card fixed m-0 w-full max-w-none flex-col overflow-hidden p-0 open:flex max-md:top-0 max-md:h-(--app-height) max-md:max-h-none md:top-[10vh] md:mx-auto md:max-h-[min(38rem,80vh)] md:w-160 md:border"
    >
      <div className="border-line flex items-center gap-1 border-b pt-[calc(0.5rem+env(safe-area-inset-top))] pr-1 pb-2 pl-3">
        <label className="border-control rounded-input bg-page focus-within:outline-ink flex min-h-12 min-w-0 flex-1 items-center gap-2 border px-3 focus-within:outline-3 focus-within:outline-offset-1">
          <Icon name="find" className="text-muted" />
          <input
            ref={input}
            type="text"
            role="combobox"
            aria-label="Jump to"
            aria-expanded="true"
            aria-controls={`${id}-list`}
            aria-activedescendant={activeId}
            aria-autocomplete="list"
            value={typed}
            placeholder="Jump to a thread, a day or a screen"
            autoComplete="off"
            autoCorrect="off"
            autoCapitalize="off"
            spellCheck={false}
            enterKeyHint="go"
            className="placeholder:text-muted min-w-0 flex-1 bg-transparent outline-none placeholder:opacity-100"
            onChange={(event) => {
              setTyped(event.target.value);
              setChosen(null);
              setLimits({});
              if (scroller.current) {
                scroller.current.scrollTop = 0;
              }
            }}
          />
        </label>
        <button
          type="button"
          className="icon-button"
          aria-label="Close quick jump"
          onClick={onClose}
        >
          <Icon name="close" />
        </button>
      </div>
      <p role="status" className="sr-only">
        {words ? (total === 0 ? "Nothing is called that." : count(total, "result")) : ""}
      </p>
      <div
        id={`${id}-list`}
        role="listbox"
        aria-label="Where to"
        className="flex min-h-0 flex-1 flex-col"
      >
        <div
          ref={scroller}
          role="presentation"
          className="relative min-h-0 flex-1 overflow-y-auto overscroll-contain"
        >
          {words !== "" && total === 0 && (
            <p aria-hidden="true" className="text-hint text-muted px-4 py-3">
              Nothing is called that.
            </p>
          )}
          {shown.map(({ name, rows, rest }) => (
            <div key={name} role="group" aria-labelledby={`${id}-${name}`} className="pb-1">
              <h2 id={`${id}-${name}`} className="section-label px-4 pt-3 pb-1">
                {NAMES[name]}
              </h2>
              {rows.map((row) => (
                <Link
                  key={row.key}
                  to={row.path}
                  {...optionFor(row.key)}
                  className={LOOK}
                  onClick={(event) =>
                    onPress(event, { key: row.key, path: row.path, isChat: row.kind === "chat" })
                  }
                >
                  <Sign row={row} />
                  <span className="flex min-w-0 items-center gap-2">
                    <span className="truncate font-semibold">
                      <Words parts={row.parts} />
                    </span>
                    {row.kind === "chat" && row.archived && (
                      <>
                        <span className="flex shrink-0 max-md:hidden">
                          <ArchivedMark />
                        </span>
                        {/* On a phone the title needs the room. */}
                        <span className="text-muted shrink-0 md:hidden">
                          <Icon name="archive" size={16} />
                          <span className="sr-only">Archived</span>
                        </span>
                      </>
                    )}
                  </span>
                  <span className="text-hint text-muted whitespace-nowrap">
                    {hintOf(row, today, now)}
                  </span>
                </Link>
              ))}
              {rest > 0 && (
                // The keys are heard at the box, which keeps the focus.
                // oxlint-disable-next-line jsx-a11y/click-events-have-key-events
                <div
                  {...optionFor(moreKey(name))}
                  className={cn(LOOK, "text-hint text-muted cursor-pointer font-semibold")}
                  onClick={() => showMore(name)}
                >
                  <Icon name="down" />
                  {Math.min(rest, MORE)} more
                </div>
              )}
            </div>
          ))}
        </div>
        <Link
          to={searchFor(words)}
          {...optionFor(SEARCH)}
          className={cn(
            LOOK,
            "border-line border-t pb-[calc(0.375rem+env(safe-area-inset-bottom))]",
          )}
          onClick={(event) =>
            onPress(event, { key: SEARCH, path: searchFor(words), isChat: false })
          }
        >
          <Icon name="find" className="text-muted" />
          <span className="col-span-2 truncate font-semibold">
            {words ? `Search messages for “${words}”` : "Search messages"}
          </span>
        </Link>
      </div>
    </dialog>
  );
}

/**
 * Remembers what has the focus and where in its text the cursor is. Returns the way back there. A
 * dialog gives the focus back by itself, but Chrome does so while the page still counts as covered:
 * the cursor is then at the start, and what is typed goes nowhere.
 */
function keepFocus(): () => void {
  const from = document.activeElement;
  if (!(from instanceof HTMLElement) || from === document.body) {
    return () => {};
  }
  const isText = from instanceof HTMLTextAreaElement || from instanceof HTMLInputElement;
  const [start, end] = isText ? [from.selectionStart, from.selectionEnd] : [null, null];
  return () => {
    if (!from.isConnected) {
      return;
    }
    from.blur();
    // Asking for its size has the page laid out without the dialog.
    from.getBoundingClientRect();
    from.focus({ preventScroll: true });
    // Some kinds of boxes have no place in their text to tell.
    if (isText && start !== null && end !== null) {
      from.setSelectionRange(start, end);
    }
  };
}

/**
 * The quick jump over whatever screen is open: a box to type into that leads to any chat, day or
 * screen by what it is called.
 */
export function QuickJump({
  routes,
  bot,
  children,
}: {
  /** What the router has. The screens are found in it. */
  routes: RouteObject[];
  bot: string;
  children: ReactNode;
}) {
  const { me, list, thread } = useDeskState();
  const navigate = useNavigate();
  const location = useLocation();
  const isCoarse = useCoarsePointer();
  /** Set while it is open: where it was opened, when, and which chats the person had been in. */
  const [opened, setOpened] = useState<{ on: string; at: number; visited: string[] } | null>(null);
  const isOpen = opened !== null;
  const dialog = useRef<HTMLDialogElement>(null);
  const hasPads = me?.pads.on ?? false;
  const zone = me?.pads.time_zone ?? "UTC";
  const hasArchived = (list?.archived ?? 0) > 0;
  const current = thread?.id ?? null;
  const chats = useTitles(isOpen);
  const padTodos = useOpenTodos(isOpen && hasPads);

  const inChat = thread?.state === "ready" ? thread.id : null;
  useEffect(() => {
    if (inChat) {
      noteVisit(inChat);
    }
  }, [inChat]);

  const { pathname } = location;
  /** What had the focus, and how to give it back. */
  const before = useRef<(() => void) | null>(null);
  const open = useCallback(() => {
    before.current = keepFocus();
    setOpened({ on: pathname, at: Date.now(), visited: readVisits() });
  }, [pathname]);
  const shut = useCallback(() => {
    dialog.current?.close();
    setOpened(null);
    // Once: the dialog says that it closed after this, and the focus may have gone on by then.
    const giveBack = before.current;
    before.current = null;
    giveBack?.();
  }, []);
  useJumpKeys(isOpen, () => (isOpen ? shut() : open()), shut);
  // The page went elsewhere by itself, as with a swipe back or a tap on a notification.
  if (opened && opened.on !== pathname) {
    setOpened(null);
  }

  const at = opened?.at ?? 0;
  const today = todayIn(zone, at);
  const visited = opened?.visited;
  const places = useMemo<Places>(
    () => ({
      chats,
      screens: screensIn(routes, bot, { pads: hasPads, archived: hasArchived }),
      todos: padTodos.flatMap((todo) => {
        const path = padPath(todo, today, todo.line);
        return path ? [{ path, text: withoutMarks(todo.text).text, day: todo.day }] : [];
      }),
      today: hasPads ? today : null,
      visited: visited ?? [],
      current,
      dayPath,
    }),
    [chats, routes, bot, hasPads, hasArchived, padTodos, today, visited, current],
  );

  const go = (path: string, isChat: boolean) => {
    before.current = null;
    dialog.current?.close();
    setOpened(null);
    // What had the focus is on the screen that is left.
    if (document.activeElement instanceof HTMLElement) {
      document.activeElement.blur();
    }
    void navigate(path, {
      replace: path === location.pathname + location.search,
      // A phone would put its keyboard over what there is to read.
      ...(isChat && !isCoarse ? { state: { write: true } } : {}),
    });
  };
  return (
    <QuickJumpContext value={open}>
      {children}
      {opened && (
        <Palette
          dialog={dialog}
          places={places}
          today={today}
          now={at}
          searchFor={(words) => searchPath(routes, location, words)}
          onGo={go}
          onClose={shut}
        />
      )}
    </QuickJumpContext>
  );
}
